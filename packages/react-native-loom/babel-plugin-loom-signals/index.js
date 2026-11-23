/**
 * The `loom-signals` Babel plugin.
 *
 * Opt-in per file: a `"use loom"` directive at the top of the file. Without it the file is left
 * exactly as written. With it:
 *
 *   const [x, setX] = useState(init)   ->   const [x, setX] = useLoomState(init)
 *
 * and every read of `x` in the component body is pointed at the signal:
 *   - a direct JSX child or attribute value (`<Text>{x}</Text>`, `opacity={x}`, and a flat
 *     `style={{opacity: x}}`) stays `x`: the binding turns it into a host update with no render;
 *   - a dependency array of a React hook gets `x.value` (the effect must re-run);
 *   - a handler or effect callback (a nested function) gets `x.peek()`: no tracking, and it never
 *     marks the component as having read its state;
 *   - every other read gets `x.value`.
 * `setX` is untouched.
 *
 * Derived JSX expressions (`{x * 2}`, template strings) are phase 5b: they read `x.value`, which is
 * correct (a re-render per change), just not the cheapest form. A read this plugin cannot classify
 * with certainty makes it keep `useState` for that variable: it never emits a wrong rewrite.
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

  /** A JSX child or attribute value, or a value in a flat object literal that is one. */
  function isRenderValuePosition(read) {
    let path = read;
    let parent = read.parentPath;
    if (parent.isJSXExpressionContainer()) {
      const container = parent.parentPath;
      return container.isJSXElement() || container.isJSXFragment();
    }
    if (parent.isJSXAttribute()) {
      return true;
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
        return parent.parentPath.isJSXAttribute();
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
   * What one read becomes: 'leave' (a signal object is the value the renderer binds), 'value'
   * (`x.value`), or 'peek' (`x.peek()`, in a nested function).
   */
  function classify(read, component) {
    if (isUnsafe(read)) {
      return null;
    }
    const nested = read.getFunctionParent() !== component;
    if (nested) {
      // A handler or an effect callback: read the value without tracking anything or marking the
      // component as having looked at its state. A JSX child here is event-time output, not the
      // render, so it needs the value too.
      return 'peek';
    }
    if (isRenderValuePosition(read)) {
      return 'leave';
    }
    if (isHookDependency(read)) {
      return 'value';
    }
    return 'value';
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

  /** The local name of an existing `useLoomState` import from the Loom entry, or null. */
  function existingLoomImport(programPath) {
    for (const statement of programPath.node.body) {
      if (statement.type !== 'ImportDeclaration' || statement.source.value !== LOOM_ENTRY) {
        continue;
      }
      for (const specifier of statement.specifiers) {
        if (
          specifier.type === 'ImportSpecifier' &&
          specifier.imported.type === 'Identifier' &&
          specifier.imported.name === 'useLoomState'
        ) {
          return specifier.local.name;
        }
      }
    }
    return null;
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
            candidates.push({declaration, value, setter, component, valueBinding, setterBinding});
          },
        });

        let needsImport = false;
        let importName = null;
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
            // A JSX child that is a raw JSX expression of the signal itself is left for the
            // renderer; nothing to rewrite.
            if (kind !== 'leave') {
              rewrites.push([read, kind]);
            }
          }
          if (bailed) {
            continue;
          }
          if (importName === null) {
            const existing = existingLoomImport(programPath);
            importName =
              existing !== null
                ? existing
                : programPath.scope.hasBinding('useLoomState')
                  ? programPath.scope.generateUidIdentifier('useLoomState').name
                  : 'useLoomState';
            needsImport = existing === null;
          }
          for (const [read, kind] of rewrites) {
            if (kind === 'value') {
              const parent = read.parentPath;
              if (parent.isObjectProperty() && parent.node.shorthand && parent.node.value === read.node) {
                parent.node.shorthand = false;
              }
              read.replaceWith(memberOf(read.node, 'value'));
            } else {
              read.replaceWith(t.callExpression(memberOf(read.node, 'peek'), []));
            }
          }
          candidate.declaration.node.init.callee = t.identifier(importName);
        }

        if (needsImport) {
          programPath.unshiftContainer(
            'body',
            t.importDeclaration(
              [t.importSpecifier(t.identifier(importName), t.identifier('useLoomState'))],
              t.stringLiteral(LOOM_ENTRY),
            ),
          );
        }
      },
    },
  };
};
