'use strict';

/**
 * The `fold` feature. A host tree is JSX whose elements are `View` imported from 'react-native', nested in each
 * other. For each outermost one with at least one more View inside it, the plugin
 *   - hoists one descriptor to module scope: `const _loomD1 = _loom.define([...])`, with the static props baked in;
 *   - replaces the JSX with `_loom.block(_loomD1, key, [dynamic values], [holes])`.
 * Children that are not a View (a Text, a component, a fragment, any expression) are holes: they stay as they were
 * and become the block's direct React children. Anything the plugin cannot decide leaves the JSX untouched, for the
 * runtime fold: spread props, props `View` rewrites (aria-*, id, ...), a string child, a key below the root.
 * In development each such tree is reported with its reason and file:line (LoomBlockRuntime `fallback`).
 *
 * Text is not compiled: its props depend on the platform and on style values (loomHostTextProps), so a Text is a hole.
 */
const RUNTIME = 'react-native/Libraries/Renderer/loom/LoomBlockRuntime';

// The props View.js rewrites (its VIEW_OWN_PROPS) and the one with a development wrapper: those Views keep the
// runtime path, which applies the same mapping.
const REWRITTEN = new Set([
  'accessibilityState', 'accessibilityValue', 'aria-busy', 'aria-checked', 'aria-disabled', 'aria-expanded', 'aria-hidden',
  'aria-label', 'aria-labelledby', 'aria-live', 'aria-modal', 'aria-selected', 'aria-valuemax', 'aria-valuemin',
  'aria-valuenow', 'aria-valuetext', 'id', 'tabIndex', 'experimental_onSafeAreaInsetsChange',
]);

module.exports = function foldFeature(api) {
  const t = api.types;
  const development = api.env() !== 'production';

  function isReactNativeView(path, name) {
    const binding = path.scope.getBinding(name);
    if (binding === undefined || binding.kind !== 'module') {
      return false;
    }
    const spec = binding.path;
    return (
      spec.isImportSpecifier() &&
      spec.parent.source.value === 'react-native' &&
      (spec.node.imported.name === 'View' || spec.node.imported.value === 'View')
    );
  }

  function isViewElement(path) {
    const name = path.node.openingElement.name;
    return t.isJSXIdentifier(name) && isReactNativeView(path, name.name);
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

  /**
   * Describes one View element. Returns `{spec, views}` (the node array AST), or `{reason}` when it cannot be a node.
   * `ctx` collects the dynamic values and the holes of the whole tree.
   */
  function describe(path, ctx, isRoot) {
    const element = path.node;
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
      if (REWRITTEN.has(name)) {
        return {reason: 'the prop "' + name + '" is rewritten by View'};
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
          return {reason: 'a key below the root View'};
        }
        key = value === null ? t.booleanLiteral(true) : value;
        continue;
      }
      if (name === 'ref' || /^on[A-Z]/.test(name)) {
        handled = true;
      }
      let slot;
      if (value === null) {
        slot = t.booleanLiteral(true);
      } else if (t.isJSXElement(value) || t.isJSXFragment(value)) {
        ctx.values.push(value);
        slot = t.callExpression(t.memberExpression(t.identifier(ctx.rt), t.identifier('s')), [t.numericLiteral(ctx.values.length - 1)]);
        bound = true;
      } else if (isStatic(value)) {
        slot = value;
      } else {
        ctx.values.push(value);
        slot = t.callExpression(t.memberExpression(t.identifier(ctx.rt), t.identifier('s')), [t.numericLiteral(ctx.values.length - 1)]);
        bound = true;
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
        if (/[^\s]/.test(node.value) === false && node.value.indexOf('\n') !== -1) {
          continue; // whitespace between lines: JSX drops it
        }
        const cleaned = t.react.buildChildren({children: [node]});
        if (cleaned.length === 0) {
          continue;
        }
        return {reason: 'a string child of a View'};
      }
      if (t.isJSXExpressionContainer(node)) {
        if (t.isJSXEmptyExpression(node.expression)) {
          continue;
        }
        if (t.isStringLiteral(node.expression) || t.isNumericLiteral(node.expression) || t.isTemplateLiteral(node.expression)) {
          return {reason: 'a string child of a View'};
        }
        children.push(addHole(ctx, node.expression));
        continue;
      }
      if (t.isJSXElement(node) && isViewElement(child)) {
        const mark = {values: ctx.values.length, holes: ctx.holes.length, views: ctx.views};
        const inner = describe(child, ctx, false);
        if (inner.reason !== undefined) {
          ctx.values.length = mark.values; // what the failed View collected goes back; the View itself is a hole
          ctx.holes.length = mark.holes;
          ctx.views = mark.views;
        } else {
          children.push(inner.spec);
          handled = handled || inner.handled;
          ctx.views++;
          continue;
        }
      }
      children.push(addHole(ctx, node)); // a Text, a component, a fragment, or a View the plugin cannot decide
    }
    const needsHandle = handled || children.some(child => child.needsHandle === true);
    const spec = t.arrayExpression([
      t.stringLiteral('RCTView'),
      t.objectExpression(props),
      t.arrayExpression(children),
      t.booleanLiteral(needsHandle),
      t.numericLiteral(0), // the host type, set by the runtime (the native View component)
      t.booleanLiteral(bound),
    ]);
    spec.needsHandle = needsHandle;
    return {spec, handled: needsHandle, key};
  }

  function addHole(ctx, expression) {
    ctx.holes.push(expression);
    return t.callExpression(t.memberExpression(t.identifier(ctx.rt), t.identifier('h')), [t.numericLiteral(ctx.holes.length - 1)]);
  }

  /** Whether the tree has a descendant View (a single View gains nothing from being a block). */
  function hasInnerView(path) {
    let found = false;
    path.traverse({
      JSXElement(inner) {
        if (isViewElement(inner)) {
          found = true;
          inner.stop();
        }
      },
    });
    return found;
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
              t.callExpression(t.memberExpression(t.identifier(fold.rt), t.identifier('define')), [entry.spec]),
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
      if (!isViewElement(path) || !hasInnerView(path)) {
        return;
      }
      const fold = state.loomFold;
      const ctx = {rt: fold.rt, values: [], holes: [], views: 1};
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
      fold.descs.push({id, spec: result.spec});
      const call = t.callExpression(t.memberExpression(t.identifier(fold.rt), t.identifier('block')), [
        t.identifier(id),
        result.key === null ? t.identifier('undefined') : result.key,
        ctx.values.length === 0 ? t.memberExpression(t.identifier(fold.rt), t.identifier('none')) : t.arrayExpression(ctx.values),
        ctx.holes.length === 0 ? t.nullLiteral() : t.arrayExpression(ctx.holes),
      ]);
      path.replaceWith(call);
    },
  };
};
