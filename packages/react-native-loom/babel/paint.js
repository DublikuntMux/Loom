'use strict';

/**
 * The `paint` feature: a `paint(...)` call inside a component that reads nothing from the component is built once,
 * on first use, instead of on every render.
 *
 *   function Card() {
 *     return <View paint={paint(({w, h}) => [roundRect({w, h, fill: '#4f7cff'})])} />;
 *   }
 *
 * becomes
 *
 *   let _paint;
 *   function Card() {
 *     return <View paint={_paint || (_paint = paint(...))} />;
 *   }
 *
 * A call is moved only when everything it reads is an import, a module-level `const` or function, one of a few
 * pure globals, or declared inside the call itself (the `w` and `h` of the build function). A call that reads a
 * prop, a hook result or a local of the component stays where it is. The call is not moved out of module scope,
 * where it already runs once, and a call that uses `this`, `arguments`, `Math.random` or `Date` is left alone.
 */
const PURE_GLOBALS = new Set(['Math', 'undefined', 'NaN', 'Infinity', 'Number', 'String', 'Boolean']);
const IMPURE_MEMBERS = new Set(['random', 'now']);

module.exports = function paintFeature(api) {
  const t = api.types;
  const done = new WeakSet();

  function isLoomPaint(path) {
    const callee = path.node.callee;
    if (!t.isIdentifier(callee)) {
      return false;
    }
    const binding = path.scope.getBinding(callee.name);
    if (binding === undefined || binding.kind !== 'module' || !binding.path.isImportSpecifier() || binding.path.parent.source.value !== 'react-native-loom') {
      return false;
    }
    const imported = binding.path.node.imported.name || binding.path.node.imported.value;
    return imported === 'paint';
  }

  function hoistable(callPath) {
    let ok = true;
    callPath.traverse({
      ThisExpression(p) {
        ok = false;
        p.stop();
      },
      Identifier(p) {
        if (p.node.name === 'arguments' && p.isReferencedIdentifier()) {
          ok = false;
          p.stop();
          return;
        }
        if (!p.isReferencedIdentifier()) {
          return;
        }
        const name = p.node.name;
        const binding = p.scope.getBinding(name);
        if (binding === undefined) {
          if (!PURE_GLOBALS.has(name) && !(name === 'Date')) {
            ok = false;
            p.stop();
          } else if (name === 'Date') {
            ok = false;
            p.stop();
          }
          return;
        }
        if (binding.path.isDescendant(callPath)) {
          return;
        }
        if (!binding.scope.path.isProgram()) {
          ok = false;
          p.stop();
          return;
        }
        const kind = binding.kind;
        const stable = kind === 'module' || ((kind === 'const' || kind === 'hoisted') && binding.constant);
        if (!stable) {
          ok = false;
          p.stop();
        }
      },
      MemberExpression(p) {
        const prop = p.node.property;
        if (!p.node.computed && t.isIdentifier(prop) && IMPURE_MEMBERS.has(prop.name)) {
          ok = false;
          p.stop();
        }
      },
      AwaitExpression(p) {
        ok = false;
        p.stop();
      },
      YieldExpression(p) {
        ok = false;
        p.stop();
      },
    });
    return ok;
  }

  return {
    programEnter() {},
    programExit() {},
    jsxElement() {},
    callExpression(path) {
      if (done.has(path.node) || !isLoomPaint(path) || path.getFunctionParent() === null) {
        return;
      }
      const args = path.node.arguments;
      if (args.length === 0 || args.length > 2 || !(t.isArrowFunctionExpression(args[0]) || t.isFunctionExpression(args[0]))) {
        return;
      }
      if (args[0].async || args[0].generator) {
        return;
      }
      // Inside another paint's build function it is part of that one.
      if (path.findParent(p => p.isCallExpression() && done.has(p.node)) !== null) {
        return;
      }
      if (!hoistable(path)) {
        return;
      }
      const program = path.findParent(p => p.isProgram());
      const slot = program.scope.generateUidIdentifier('paint');
      const original = path.node;
      done.add(original);
      path.replaceWith(t.logicalExpression('||', slot, t.parenthesizedExpression(t.assignmentExpression('=', t.cloneNode(slot), original))));
      const decl = t.variableDeclaration('let', [t.variableDeclarator(slot)]);
      const body = program.get('body');
      let at = 0;
      while (at < body.length && body[at].isImportDeclaration()) {
        at++;
      }
      if (at === 0) {
        program.unshiftContainer('body', decl);
      } else {
        body[at - 1].insertAfter(decl);
      }
    },
  };
};
