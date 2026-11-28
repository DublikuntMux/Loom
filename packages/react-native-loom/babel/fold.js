'use strict';

/**
 * The `fold` feature. A host tree is JSX whose elements are `View` or `Text` imported from 'react-native', nested in
 * each other. For each outermost one with at least two host elements in it, the plugin
 *   - hoists one descriptor to module scope: `const _loomD1 = _loom.define([...], () => [View, Text])`, with the static
 *     props baked in and the module's own names for the two components (checked once at runtime, see `types`);
 *   - replaces the JSX with `_loom.block(_loomD1, key, [dynamic values], [holes])`.
 * Children that are not a View or a Text (a component, a fragment, any expression) are holes: they stay as they were
 * and become the block's direct React children. Anything the plugin cannot decide leaves the JSX untouched:
 * spread props, props `View` rewrites (aria-*, id, ...), props `Text` handles itself (accessibility, press, selection),
 * a string child of a View, a key below the root. In development each such tree is reported with its reason and
 * file:line (LoomBlockRuntime `fallback`).
 *
 * Text: static string children are baked in; a dynamic child of a Text is a text slot (a string, a number or a
 * signal, which the block binds; the runtime renders the tree unfolded for the rare value that is an element), a signal the plugin can see
 * (`useLoomSignal`, `useLoomComputed`) is a signal slot, an element, an array or a `children` is a hole. The native
 * props of a Text are mapped by Text.js `loomBlockTextProps`: once for a Text whose props are all static, otherwise
 * when a dynamic prop changes.
 */
const RUNTIME = 'react-native/Libraries/Renderer/loom/LoomBlockRuntime';

// The props View.js rewrites (its VIEW_OWN_PROPS) and the one with a development wrapper: those Views stay unfolded,
// where the JSX runtime applies the same mapping.
const REWRITTEN = new Set([
  'accessibilityState', 'accessibilityValue', 'aria-busy', 'aria-checked', 'aria-disabled', 'aria-expanded', 'aria-hidden',
  'aria-label', 'aria-labelledby', 'aria-live', 'aria-modal', 'aria-selected', 'aria-valuemax', 'aria-valuemin',
  'aria-valuenow', 'aria-valuetext', 'id', 'tabIndex', 'experimental_onSafeAreaInsetsChange',
]);

// The props TextImpl handles itself and `loomBlockTextProps` does not (Text.js TEXT_IMPL_OWN_PROPS minus the ones it
// passes on): a Text that has one stays a real Text, a hole.
const TEXT_OWN = new Set([
  'accessible', 'accessibilityLabel', 'accessibilityRole', 'accessibilityState', 'aria-busy', 'aria-checked',
  'aria-disabled', 'aria-expanded', 'aria-hidden', 'aria-label', 'aria-live', 'aria-selected', 'disabled', 'onLongPress',
  'onPress', 'onPressIn', 'onPressOut', 'onResponderGrant', 'onResponderMove', 'onResponderRelease',
  'onResponderTerminate', 'onResponderTerminationRequest', 'onStartShouldSetResponder', 'pressRetentionOffset',
  'selectable', 'selectionColor', 'suppressHighlighting', 'children',
]);
const SIGNAL_HOOKS = new Set(['useLoomSignal', 'useLoomComputed']);

module.exports = function foldFeature(api) {
  const t = api.types;
  const development = api.env() !== 'production';

  function importedFrom(path, name, source) {
    const binding = path.scope.getBinding(name);
    if (binding === undefined || binding.kind !== 'module') {
      return null;
    }
    const spec = binding.path;
    if (!spec.isImportSpecifier() || spec.parent.source.value !== source) {
      return null;
    }
    return spec.node.imported.name || spec.node.imported.value;
  }

  /** 'View', 'Text' or null: the element is the host component of react-native with that name. */
  function hostKind(path) {
    const name = path.node.openingElement.name;
    if (!t.isJSXIdentifier(name)) {
      return null;
    }
    const imported = importedFrom(path, name.name, 'react-native');
    return imported === 'View' || imported === 'Text' ? imported : null;
  }

  function isHostElement(path) {
    return hostKind(path) !== null;
  }

  /** Whether the expression is a signal the plugin can see: a `const` bound to `useLoomSignal(...)` or `useLoomComputed(...)`. */
  function isKnownSignal(path, node) {
    if (!t.isIdentifier(node)) {
      return false;
    }
    const binding = path.scope.getBinding(node.name);
    if (binding === undefined || binding.kind !== 'const' || !binding.path.isVariableDeclarator()) {
      return false;
    }
    const init = binding.path.node.init;
    return (
      t.isCallExpression(init) &&
      t.isIdentifier(init.callee) &&
      SIGNAL_HOOKS.has(importedFrom(binding.path, init.callee.name, 'react-native-loom'))
    );
  }

  /** A prop value that can never be a signal (nor hold one): a function, JSX or a computed primitive. */
  function neverSignal(name, node) {
    return (
      name === 'ref' ||
      /^on[A-Z]/.test(name) ||
      t.isFunction(node) ||
      t.isJSXElement(node) ||
      t.isTemplateLiteral(node) ||
      t.isBinaryExpression(node) ||
      t.isUnaryExpression(node)
    );
  }

  /** Whether the expression, used as a child of a Text, is an element or a list rather than a string. */
  function looksLikeElements(node) {
    let found = false;
    const visit = inner => {
      if (found || inner === null || typeof inner !== 'object') {
        return;
      }
      if (t.isJSXElement(inner) || t.isJSXFragment(inner)) {
        found = true;
        return;
      }
      if (t.isFunction(inner)) {
        return;
      }
      if (t.isCallExpression(inner) && t.isMemberExpression(inner.callee) && t.isIdentifier(inner.callee.property) && /^(map|filter|flatMap|concat|slice)$/.test(inner.callee.property.name)) {
        found = true;
        return;
      }
      if ((t.isIdentifier(inner) && inner.name === 'children') || (t.isMemberExpression(inner) && t.isIdentifier(inner.property) && inner.property.name === 'children')) {
        found = true;
        return;
      }
      for (const key of t.VISITOR_KEYS[inner.type] || []) {
        const child = inner[key];
        if (Array.isArray(child)) {
          child.forEach(visit);
        } else {
          visit(child);
        }
      }
    };
    visit(node);
    return found;
  }

  /** A static style that carries `userSelect` needs the selectable text component: not a folded node. */
  function hasUserSelect(node) {
    if (t.isArrayExpression(node)) {
      return node.elements.some(element => element !== null && hasUserSelect(element));
    }
    return (
      t.isObjectExpression(node) &&
      node.properties.some(prop => t.isObjectProperty(prop) && ((t.isIdentifier(prop.key) && prop.key.name === 'userSelect') || (t.isStringLiteral(prop.key) && prop.key.value === 'userSelect')))
    );
  }

  /** A value the compiler can bake in: literals, and objects and arrays of them. */
  function isStatic(node) {
    if (t.isStringLiteral(node) || t.isNumericLiteral(node) || t.isBooleanLiteral(node) || t.isNullLiteral(node)) {
      return true;
    }
    if (t.isUnaryExpression(node) && node.operator === '-' && t.isNumericLiteral(node.argument)) {
      return true;
    }
    if (t.isTemplateLiteral(node) && node.expressions.length === 0) {
      return true;
    }
    if (t.isArrayExpression(node)) {
      return node.elements.every(element => element !== null && isStatic(element));
    }
    if (t.isObjectExpression(node)) {
      return node.properties.every(
        prop => t.isObjectProperty(prop) && !prop.computed && (t.isIdentifier(prop.key) || t.isStringLiteral(prop.key)) && isStatic(prop.value),
      );
    }
    return false;
  }

  function valueCall(ctx, name, index) {
    return t.callExpression(t.memberExpression(t.identifier(ctx.rt), t.identifier(name)), [t.numericLiteral(index)]);
  }

  /** Adds a dynamic value; returns its `s(n)` slot expression. */
  function addValue(ctx, node, name) {
    ctx.items.push({kind: 'v', node});
    return valueCall(ctx, name || 's', ctx.values++);
  }

  /**
   * Describes one View or Text element. Returns `{spec, handled}` (the node array AST), or `{reason}` when it cannot
   * be a node. `ctx` collects the dynamic values and the holes of the whole tree.
   */
  function describe(path, ctx, isRoot) {
    const element = path.node;
    const isText = hostKind(path) === 'Text';
    // The module's own name for the component: `define` checks at runtime that it is still React Native's.
    const kind = isText ? 'Text' : 'View';
    const local = element.openingElement.name.name;
    if (ctx.locals[kind] === undefined) {
      ctx.locals[kind] = local;
    } else if (ctx.locals[kind] !== local) {
      return {reason: 'two names for ' + kind};
    }
    const props = [];
    let handled = false;
    let bound = false;
    let key = null;
    for (const attribute of element.openingElement.attributes) {
      if (t.isJSXSpreadAttribute(attribute)) {
        return {reason: 'spread props'};
      }
      if (!t.isJSXIdentifier(attribute.name)) {
        return {reason: 'a namespaced prop name'};
      }
      const name = attribute.name.name;
      if (name === '__self' || name === '__source') {
        continue; // development metadata the JSX transform adds itself
      }
      if (isText ? TEXT_OWN.has(name) : REWRITTEN.has(name)) {
        return {reason: 'the prop "' + name + '" is ' + (isText ? 'handled' : 'rewritten') + ' by ' + (isText ? 'Text' : 'View')};
      }
      let value = attribute.value;
      if (value !== null && t.isJSXExpressionContainer(value)) {
        if (t.isJSXEmptyExpression(value.expression)) {
          return {reason: 'an empty prop value'};
        }
        value = value.expression;
      }
      if (name === 'key') {
        if (!isRoot) {
          return {reason: 'a key below the root'};
        }
        key = value === null ? t.booleanLiteral(true) : value;
        continue;
      }
      if (name === 'ref' || /^on[A-Z]/.test(name)) {
        handled = true;
      }
      if (isText && name === 'style' && value !== null && hasUserSelect(value)) {
        return {reason: 'a Text style with userSelect'};
      }
      let slot;
      if (value === null) {
        slot = t.booleanLiteral(true);
      } else if (!t.isJSXElement(value) && !t.isJSXFragment(value) && isStatic(value)) {
        slot = value;
      } else {
        slot = addValue(ctx, value);
        if (isKnownSignal(path, value) || !neverSignal(name, value)) {
          bound = true;
        }
      }
      props.push(t.objectProperty(t.isValidIdentifier(name, false) ? t.identifier(name) : t.stringLiteral(name), slot));
    }
    const children = [];
    const kids = path.get('children');
    for (let i = 0; i < kids.length; i++) {
      const child = kids[i];
      const node = child.node;
      if (t.isJSXSpreadChild(node)) {
        return {reason: 'a spread child'};
      }
      if (t.isJSXText(node)) {
        const cleaned = t.react.buildChildren({children: [node]});
        if (cleaned.length === 0) {
          continue; // whitespace between lines: JSX drops it
        }
        if (!isText) {
          return {reason: 'a string child of a View'};
        }
        children.push(cleaned[0]);
        continue;
      }
      if (t.isJSXExpressionContainer(node)) {
        const expression = node.expression;
        if (t.isJSXEmptyExpression(expression)) {
          continue;
        }
        if (!isText && (t.isStringLiteral(expression) || t.isNumericLiteral(expression) || t.isTemplateLiteral(expression))) {
          return {reason: 'a string child of a View'};
        }
        if (t.isStringLiteral(expression) || t.isNumericLiteral(expression) || (t.isTemplateLiteral(expression) && expression.expressions.length === 0)) {
          children.push(
            t.isStringLiteral(expression)
              ? t.stringLiteral(expression.value)
              : t.isNumericLiteral(expression)
                ? t.stringLiteral(String(expression.value))
                : t.stringLiteral(expression.quasis[0].value.cooked),
          );
          continue;
        }
        if (isText && (t.isNullLiteral(expression) || t.isBooleanLiteral(expression) || (t.isIdentifier(expression) && expression.name === 'undefined'))) {
          continue; // renders nothing
        }
        if (isText && !looksLikeElements(expression)) {
          if (isKnownSignal(path, expression)) {
            children.push(addValue(ctx, expression, 'ss'));
          } else {
            children.push(addValue(ctx, expression, 'x'));
          }
          continue;
        }
        children.push(addHole(ctx, expression));
        continue;
      }
      if (t.isJSXElement(node) && isHostElement(child) && !(isText && hostKind(child) === 'View')) {
        const mark = {items: ctx.items.length, values: ctx.values, holes: ctx.holes, views: ctx.views};
        const inner = describe(child, ctx, false);
        if (inner.reason !== undefined) {
          ctx.items.length = mark.items; // what the failed element collected goes back; the element itself is a hole
          ctx.values = mark.values;
          ctx.holes = mark.holes;
          ctx.views = mark.views;
        } else {
          children.push(inner.spec);
          handled = handled || inner.handled;
          ctx.views++;
          continue;
        }
      }
      children.push(addHole(ctx, node)); // a component, a fragment, or an element the plugin cannot decide
    }
    const needsHandle = handled || children.some(child => child.needsHandle === true);
    const parts = [
      t.stringLiteral(isText ? 'RCTText' : 'RCTView'),
      t.objectExpression(props),
      t.arrayExpression(children),
      t.booleanLiteral(needsHandle),
      isText ? t.stringLiteral('LoomText') : t.numericLiteral(0), // a View's host type is set by the runtime (the native View component)
      t.booleanLiteral(bound),
    ];
    if (isText) {
      parts.push(t.numericLiteral(1));
    }
    const spec = t.arrayExpression(parts);
    spec.needsHandle = needsHandle;
    return {spec, handled: needsHandle, key};
  }

  function addHole(ctx, expression) {
    ctx.items.push({kind: 'h', node: expression}); // source order, for the evaluation order (see hoist below)
    return t.callExpression(t.memberExpression(t.identifier(ctx.rt), t.identifier('h')), [t.numericLiteral(ctx.holes++)]);
  }

  /** Whether the tree has a descendant View or Text (a single host element gains nothing from being a block). */
  function hasInnerHost(path) {
    let found = false;
    path.traverse({
      JSXElement(inner) {
        if (isHostElement(inner)) {
          found = true;
          inner.stop();
        }
      },
    });
    return found;
  }

  /**
   * `() => [View, Text]` with the module's names for the two components (`undefined` for one the tree does not use).
   * Read at the first render, after every import of the module resolved: another Babel plugin may have pointed the
   * names at its own components (Unistyles' Program exit rewrites the 'react-native' import), and the runtime then
   * renders the tree unfolded with them.
   */
  function types(locals) {
    const name = kind => (locals[kind] === undefined ? t.identifier('undefined') : t.identifier(locals[kind]));
    return t.arrowFunctionExpression([], t.arrayExpression([name('View'), name('Text')]));
  }

  /** `rt.block(desc, key, values, holes)`: a folded tree. */
  function isFoldedBlock(node, rt) {
    return (
      t.isCallExpression(node) &&
      t.isMemberExpression(node.callee) &&
      t.isIdentifier(node.callee.object, {name: rt}) &&
      t.isIdentifier(node.callee.property, {name: 'block'}) &&
      node.arguments.length === 4
    );
  }

  /**
   * What a pure row may return: one folded block, or a conditional of them (the template is chosen per branch). Its
   * holes are decided at projection time: a hole that is itself a pure row joins the row's template, anything else
   * makes that row a React row.
   */
  function isPureReturn(node, rt) {
    if (isFoldedBlock(node, rt)) {
      return true;
    }
    if (t.isConditionalExpression(node)) {
      return isPureReturn(node.consequent, rt) && isPureReturn(node.alternate, rt);
    }
    return false;
  }

  const HOOK = /^use[A-Z0-9]/;

  /**
   * LoomList's pure-row mark (plan 7.2 item 1): a component that calls no hook and returns one folded block (its holes are decided at projection time)
   * gets `Component.loomRow = true`. The mark is necessary, not sufficient: whether an item is a native row is decided
   * per call, at projection time. Anything else (a hook, a hole, a spread, a second return shape) is not marked.
   */
  function markPureRows(program, rt) {
    const marks = [];
    program.traverse({
      Function(fn) {
        let name = null;
        let statement = null;
        if (fn.isFunctionDeclaration() && fn.node.id != null) {
          name = fn.node.id.name;
          statement = fn.parentPath.isExportNamedDeclaration() ? fn.parentPath : fn;
        } else if (fn.parentPath.isVariableDeclarator() && t.isIdentifier(fn.parent.id)) {
          name = fn.parent.id.name;
          const declaration = fn.parentPath.parentPath;
          statement = declaration.parentPath.isExportNamedDeclaration() ? declaration.parentPath : declaration;
        }
        if (name === null || !/^[A-Z]/.test(name) || !statement.parentPath.isProgram()) {
          return;
        }
        let hookFree = true;
        let returns = 0;
        let pure = true;
        const body = fn.node.body;
        if (!t.isBlockStatement(body)) {
          returns = 1;
          pure = isPureReturn(body, rt);
        }
        fn.traverse({
          CallExpression(call) {
            const callee = call.node.callee;
            const calleeName = t.isIdentifier(callee) ? callee.name : t.isMemberExpression(callee) && t.isIdentifier(callee.property) ? callee.property.name : null;
            if (calleeName !== null && HOOK.test(calleeName)) {
              hookFree = false;
            }
          },
          ReturnStatement(ret) {
            if (ret.getFunctionParent() !== fn) {
              return;
            }
            returns++;
            if (ret.node.argument == null || !isPureReturn(ret.node.argument, rt)) {
              pure = false;
            }
          },
          SpreadElement() {
            // a spread in a block call's values is fine; one that builds props for a hole already made it a hole
          },
        });
        if (hookFree && pure && returns > 0) {
          marks.push({name, statement});
        }
      },
    });
    for (const mark of marks) {
      mark.statement.insertAfter(
        t.expressionStatement(
          t.assignmentExpression('=', t.memberExpression(t.identifier(mark.name), t.identifier('loomRow')), t.booleanLiteral(true)),
        ),
      );
    }
  }

  function place(path, state) {
    const loc = path.node.loc;
    const file = (state.file.opts.filename || 'unknown').split('/').slice(-2).join('/');
    return file + ':' + (loc ? loc.start.line : 0);
  }

  return {
    programEnter(path, state) {
      state.loomFold = {descs: [], reports: [], rt: path.scope.generateUid('loom')};
    },
    programExit(path, state) {
      const fold = state.loomFold;
      if (fold.descs.length === 0 && fold.reports.length === 0) {
        return;
      }
      if (fold.descs.length > 0) {
        markPureRows(path, fold.rt);
      }
      const decls = [
        t.variableDeclaration('const', [
          t.variableDeclarator(t.identifier(fold.rt), t.callExpression(t.identifier('require'), [t.stringLiteral(RUNTIME)])),
        ]),
      ];
      fold.descs.forEach((entry, index) => {
        decls.push(
          t.variableDeclaration('const', [
            t.variableDeclarator(
              t.identifier(entry.id),
              t.callExpression(
                t.memberExpression(t.identifier(fold.rt), t.identifier('define')),
                development ? [entry.spec, types(entry.locals), t.stringLiteral(entry.place)] : [entry.spec, types(entry.locals)],
              ),
            ),
          ]),
        );
      });
      for (const report of fold.reports) {
        decls.push(
          t.expressionStatement(
            t.callExpression(t.memberExpression(t.identifier(fold.rt), t.identifier('fallback')), [t.stringLiteral(report.reason), t.stringLiteral(report.place)]),
          ),
        );
      }
      path.unshiftContainer('body', decls);
    },
    jsxElement(path, state) {
      if (!isHostElement(path) || !hasInnerHost(path)) {
        return;
      }
      const fold = state.loomFold;
      const ctx = {rt: fold.rt, items: [], values: 0, holes: 0, views: 1, locals: {}};
      const result = describe(path, ctx, true);
      if (result.reason === undefined && ctx.views < 2) {
        return; // the Views below are inside holes: nothing to absorb here
      }
      if (result.reason !== undefined) {
        if (development) {
          fold.reports.push({reason: result.reason, place: place(path, state)});
        }
        return;
      }
      const id = '_loomD' + (fold.descs.length + 1);
      fold.descs.push({id, spec: result.spec, locals: ctx.locals, place: place(path, state)});
      // Values and holes go in two arrays, but JSX evaluates its expressions in source order. When a value follows a
      // hole, the expressions that are not plain names or literals are evaluated into temporaries first, in order.
      const first = ctx.items.findIndex(item => item.kind === 'h');
      const reordered = first >= 0 && ctx.items.slice(first).some(item => item.kind === 'v');
      const prelude = [];
      const hoist = item => {
        if (!reordered || t.isIdentifier(item.node) || t.isLiteral(item.node) || t.isJSXElement(item.node)) {
          return item.node;
        }
        const temp = path.scope.generateUidIdentifier('v');
        path.scope.push({id: temp});
        prelude.push(t.assignmentExpression('=', t.cloneNode(temp), item.node));
        return t.cloneNode(temp);
      };
      const placed = ctx.items.map(item => ({kind: item.kind, node: hoist(item)}));
      const values = placed.filter(item => item.kind === 'v').map(item => item.node);
      const holes = placed.filter(item => item.kind === 'h').map(item => item.node);
      const call = t.callExpression(t.memberExpression(t.identifier(fold.rt), t.identifier('block')), [
        t.identifier(id),
        result.key === null ? t.identifier('undefined') : result.key,
        values.length === 0 ? t.memberExpression(t.identifier(fold.rt), t.identifier('none')) : t.arrayExpression(values),
        holes.length === 0 ? t.nullLiteral() : t.arrayExpression(holes),
      ]);
      path.replaceWith(prelude.length === 0 ? call : t.sequenceExpression([...prelude, call]));
    },
  };
};
