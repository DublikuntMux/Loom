'use strict';

/**
 * The `signals` feature: development names and source for signals and stores. `const count = useLoomSignal(0)`
 * becomes `useLoomSignal(0, {name: "count", source: "src/Screen.js:12"})`, so devtools shows the variable name and
 * the place instead of a stack-derived guess. The same for `useLoomComputed`, `useLoomStore`, `signal`, `computed`
 * and `createStore` (whose fields devtools then names by path: `app.user.name`). Nothing changes in a production build, and an
 * options object the author wrote (with its own `name`) is left as written. No semantic change.
 *
 * (Marking signal slots for the fold, `const n = useLoomSignal(...)` read as a text child or prop, is the fold
 * feature's `isKnownSignal`: it reads the same hooks.)
 */
const HOOKS = new Set(['useLoomSignal', 'useLoomComputed', 'useLoomStore', 'signal', 'computed', 'createStore']);

module.exports = function signalsFeature(api) {
  const t = api.types;
  const development = api.env() !== 'production';

  function hookName(path, callee) {
    if (!t.isIdentifier(callee)) {
      return null;
    }
    const binding = path.scope.getBinding(callee.name);
    if (binding === undefined || binding.kind !== 'module' || !binding.path.isImportSpecifier() || binding.path.parent.source.value !== 'react-native-loom') {
      return null;
    }
    const imported = binding.path.node.imported.name || binding.path.node.imported.value;
    return HOOKS.has(imported) ? imported : null;
  }

  return {
    programEnter() {},
    programExit() {},
    jsxElement() {},
    callExpression(path, state) {
      if (!development || hookName(path, path.node.callee) === null) {
        return;
      }
      const parent = path.parentPath;
      if (!parent.isVariableDeclarator() || !t.isIdentifier(parent.node.id)) {
        return;
      }
      const args = path.node.arguments;
      const optionsIndex = 1;
      if (args.length > optionsIndex + 1 || (args.length === optionsIndex + 1 && !t.isObjectExpression(args[optionsIndex]))) {
        return;
      }
      const existing = args.length === optionsIndex + 1 ? args[optionsIndex] : null;
      if (existing !== null && existing.properties.some(prop => !t.isObjectProperty(prop) || (t.isIdentifier(prop.key) && (prop.key.name === 'name' || prop.key.name === 'source')))) {
        return;
      }
      const loc = path.node.loc;
      const file = (state.file.opts.filename || 'unknown').split('/').slice(-2).join('/');
      const added = [
        t.objectProperty(t.identifier('name'), t.stringLiteral(parent.node.id.name)),
        t.objectProperty(t.identifier('source'), t.stringLiteral(file + ':' + (loc ? loc.start.line : 0))),
      ];
      if (existing !== null) {
        existing.properties.unshift(...added);
      } else {
        if (args.length === 0) {
          args.push(t.identifier('undefined'));
        }
        args.push(t.objectExpression(added));
      }
    },
  };
};
