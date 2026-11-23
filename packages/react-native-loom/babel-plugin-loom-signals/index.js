/**
 * The `loom-signals` Babel plugin.
 *
 * Opt-in per file: a `"use loom"` directive at the top of the file. Without it the file is left
 * exactly as written. With it:
 *
 *   const [x, setX] = useState(init)   ->   const [x, setX] = useLoomState(init)
 *
 * `x` is a read-only signal. A signal never schedules a render, so every read is pointed at the
 * cheapest correct form:
 *   - a direct JSX child or attribute value (`<Text>{x}</Text>`, `opacity={x}`, and a flat
 *     `style={{opacity: x}}`) stays `x`: the binding turns it into a host update with no render;
 *   - a nested function (handler, effect callback) gets `x.peek()`: no tracking, and it never
 *     marks the component as having looked at its state;
 *   - any other read in the component body, including a hook dependency array, gets `x$`, the
 *     value of one hoisted `const x$ = useLoomValue(x)` (unconditional, at the top of the
 *     component). Only components that really read the value in render subscribe to it.
 * `setX` is untouched.
 *
 * Derived JSX expressions (`{x * 2}`, template strings) are covered by the `x$` rule: correct, and
 * they subscribe because they really need the value. A read this plugin cannot classify with
 * certainty makes it keep `useState` for that variable: it never emits a wrong rewrite.
 */
'use strict';

const LOOM_ENTRY = 'react-native/Libraries/Loom';
const DIRECTIVE = 'use loom';

module.exports = function loomSignals({types: t}) {
  /** True for a shape this plugin cannot rewrite with certainty. */
  function isUnsafe(read) {
    const parent = read.parentPath;
    if (parent == null) {
      return true;
    }
    if (parent.isAssignmentExpression() && parent.node.left === read.node) {
      return true; // x = ...
    }
    if (parent.isUpdateExpression()) {
      return true; // x++, --x
    }
    if (parent.isJSXSpreadAttribute()) {
      return true;
    }
    if (parent.isObjectProperty() && parent.node.computed && parent.node.key === read.node) {
      return true;
    }
    return false;
  }

  /**
   * True for `View` and `Text` imported from react-native: the only elements whose props and children
   * the renderer binds. Any other component (a TextInput, a library Text, your own) would receive the
   * signal object where it expects a value, so a read passed to it is a body read (`x$`).
   */
  function isBindableElement(elementPath) {
    if (!elementPath.isJSXElement()) {
      return false;
    }
    const name = elementPath.node.openingElement.name;
    if (name.type !== 'JSXIdentifier' || (name.name !== 'View' && name.name !== 'Text')) {
      return false;
    }
    const binding = elementPath.scope.getBinding(name.name);
    if (binding == null || !binding.path.isImportSpecifier()) {
      return false;
    }
    const declaration = binding.path.parentPath;
    return declaration.isImportDeclaration() && declaration.node.source.value === 'react-native';
  }

  /** A child or attribute value of a bindable element, or a value in a flat object literal that is one. */
  function isRenderValuePosition(read) {
    let path = read;
    let parent = read.parentPath;
    if (parent.isJSXExpressionContainer()) {
      const container = parent.parentPath;
      if (container.isJSXAttribute()) {
        // An attribute value: JSXAttribute -> JSXOpeningElement -> JSXElement.
        return isBindableElement(container.parentPath.parentPath);
      }
      return isBindableElement(container); // a child: <Text>{x}</Text>
    }
    if (parent.isJSXAttribute()) {
      return false; // a bare identifier attribute value, not an expression
    }
    // style={{opacity: x}}: only value positions inside ONE object literal.
    let steps = 0;
    while (parent != null && steps < 3) {
      if (parent.isObjectProperty() && parent.node.value === path.node) {
        path = parent;
        parent = parent.parentPath;
        steps++;
        continue;
      }
      if (parent.isObjectExpression()) {
        path = parent;
        parent = parent.parentPath;
        steps++;
        continue;
      }
      if (parent.isJSXExpressionContainer()) {
        const attribute = parent.parentPath;
        return attribute.isJSXAttribute() && isBindableElement(attribute.parentPath.parentPath);
      }
      return false;
    }
    return false;
  }

  /** True when the read is an element of a React hook's dependency array. */
  function isHookDependency(read) {
    const array = read.parentPath;
    if (!array.isArrayExpression()) {
      return false;
    }
    const call = array.parentPath;
    if (!call.isCallExpression() || call.node.arguments[1] !== array.node) {
      return false;
    }
    const callee = call.node.callee;
    let name = null;
    if (callee.type === 'Identifier') {
      name = callee.name;
    } else if (callee.type === 'MemberExpression' && callee.property.type === 'Identifier') {
      name = callee.property.name;
    }
    return typeof name === 'string' && name.slice(0, 3) === 'use';
  }

  /**
   * What one read becomes: 'leave' (the signal object is what the renderer binds), 'peek'
   * (`x.peek()`, in a nested function), or 'value' (`x$`, from the hoisted `useLoomValue`).
   */
  function classify(read, component) {
    if (isUnsafe(read)) {
      return null;
    }
    // `x.value` / `x.peek()` / `x.subscribe`: the explicit signal API, already the intended form.
    const member = read.parentPath;
    if (member.isMemberExpression() && member.node.object === read.node) {
      return 'leave';
    }
    // `useLoomValue(x)` is the explicit subscribing form; rewriting its argument would subscribe twice.
    if (member.isCallExpression() && member.node.callee.type === 'Identifier' &&
        member.node.callee.name === 'useLoomValue' && member.node.arguments[0] === read.node) {
      return 'leave';
    }
    // A render position stays a binding even inside a render callback (a list's renderItem, a map).
    if (isRenderValuePosition(read)) {
      return 'leave';
    }
    if (read.getFunctionParent() !== component) {
      return 'peek';
    }
    return 'value'; // the body read, a hook dependency array, a derived expression
  }

  function isUseStateCall(node) {
    if (node == null || node.type !== 'CallExpression') {
      return false;
    }
    const callee = node.callee;
    if (callee.type === 'Identifier') {
      return callee.name === 'useState';
    }
    return (
      callee.type === 'MemberExpression' &&
      !callee.computed &&
      callee.property.type === 'Identifier' &&
      callee.property.name === 'useState'
    );
  }

  /** The local name `setX` is only ever called, never stored or passed. */
  function setterIsSafe(binding) {
    for (const reference of binding.referencePaths) {
      const parent = reference.parentPath;
      if (!parent.isCallExpression() || parent.node.callee !== reference.node) {
        return false;
      }
    }
    return true;
  }

  function loomImportPath(programPath) {
    for (const statement of programPath.get('body')) {
      if (statement.isImportDeclaration() && statement.node.source.value === LOOM_ENTRY) {
        return statement;
      }
    }
    return null;
  }

  /** The local name of `imported` from the Loom entry, adding it to the import when missing. */
  function ensureLoomImport(programPath, imported) {
    const declaration = loomImportPath(programPath);
    if (declaration !== null) {
      for (const specifier of declaration.node.specifiers) {
        if (
          specifier.type === 'ImportSpecifier' &&
          specifier.imported.type === 'Identifier' &&
          specifier.imported.name === imported
        ) {
          return specifier.local.name;
        }
      }
    }
    const local = programPath.scope.hasBinding(imported)
      ? programPath.scope.generateUidIdentifier(imported).name
      : imported;
    const specifier = t.importSpecifier(t.identifier(local), t.identifier(imported));
    if (declaration !== null) {
      declaration.pushContainer('specifiers', specifier);
    } else {
      programPath.unshiftContainer(
        'body',
        t.importDeclaration([specifier], t.stringLiteral(LOOM_ENTRY)),
      );
    }
    return local;
  }

  /** Drops `useState` from its import when the rewrites left no reference to it. */
  function trimUseState(programPath) {
    programPath.scope.crawl();
    const binding = programPath.scope.getBinding('useState');
    if (binding == null || binding.referencePaths.length !== 0) {
      return;
    }
    const specifier = binding.path;
    if (!specifier.isImportSpecifier()) {
      return;
    }
    const declaration = specifier.parentPath;
    specifier.remove();
    if (declaration.node.specifiers.length === 0) {
      declaration.remove();
    }
  }

  function memberOf(node, name) {
    return t.memberExpression(t.cloneNode(node), t.identifier(name));
  }

  return {
    name: 'loom-signals',
    visitor: {
      Program(programPath) {
        const directives = programPath.node.directives;
        if (!directives.some(directive => directive.value.value === DIRECTIVE)) {
          return;
        }
        const candidates = [];
        programPath.traverse({
          VariableDeclarator(declaration) {
            const {node} = declaration;
            if (!isUseStateCall(node.init)) {
              return;
            }
            if (node.id.type !== 'ArrayPattern' || node.id.elements.length !== 2) {
              return;
            }
            const [value, setter] = node.id.elements;
            if (value == null || setter == null || value.type !== 'Identifier' || setter.type !== 'Identifier') {
              return;
            }
            const component = declaration.getFunctionParent();
            if (component == null) {
              return;
            }
            const valueBinding = declaration.scope.getBinding(value.name);
            const setterBinding = declaration.scope.getBinding(setter.name);
            if (valueBinding == null || setterBinding == null) {
              return;
            }
            candidates.push({declaration, value, component, valueBinding, setterBinding});
          },
        });

        let rewrittenAny = false;
        for (const candidate of candidates) {
          if (!setterIsSafe(candidate.setterBinding)) {
            continue;
          }
          const rewrites = [];
          let bailed = false;
          for (const read of candidate.valueBinding.referencePaths) {
            const kind = classify(read, candidate.component);
            if (kind === null) {
              bailed = true;
              break;
            }
            if (kind !== 'leave') {
              rewrites.push([read, kind]);
            }
          }
          if (bailed) {
            continue;
          }

          const stateHook = ensureLoomImport(programPath, 'useLoomState');
          let valueName = null;
          if (rewrites.some(([, kind]) => kind === 'value')) {
            const base = candidate.value.name + '$';
            valueName = candidate.component.scope.hasBinding(base)
              ? candidate.component.scope.generateUidIdentifier(base).name
              : base;
            ensureLoomImport(programPath, 'useLoomValue');
          }

          for (const [read, kind] of rewrites) {
            if (kind === 'peek') {
              const peekParent = read.parentPath;
              if (peekParent.isObjectProperty() && peekParent.node.shorthand && peekParent.node.value === read.node) {
                peekParent.node.shorthand = false; // {x} -> {x: x.peek()}
              }
              read.replaceWith(t.callExpression(memberOf(read.node, 'peek'), []));
              continue;
            }
            const parent = read.parentPath;
            if (parent.isObjectProperty() && parent.node.shorthand && parent.node.value === read.node) {
              parent.node.shorthand = false; // {x} -> {x: x$}
            }
            read.replaceWith(t.identifier(valueName));
          }

          candidate.declaration.node.init.callee = t.identifier(stateHook);

          if (valueName !== null) {
            // Unconditional, once, as early as `x` is in scope: right after the state declaration.
            candidate.declaration.getStatementParent().insertAfter(
              t.variableDeclaration('const', [
                t.variableDeclarator(
                  t.identifier(valueName),
                  t.callExpression(t.identifier(ensureLoomImport(programPath, 'useLoomValue')), [
                    t.identifier(candidate.value.name),
                  ]),
                ),
              ]),
            );
          }
          rewrittenAny = true;
        }

        if (rewrittenAny) {
          trimUseState(programPath);
        }
      },
    },
  };
};
