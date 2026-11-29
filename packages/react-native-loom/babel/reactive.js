'use strict';

/**
 * The `reactive` feature: signal and store reads need no hook. In a file that uses Loom state (it imports
 * react-native-loom or its alias react-native/Libraries/Loom, or a module that exports a signal or a store), the
 * compiler rewrites two kinds of read.
 *
 * 1. A read inside JSX, on a `View` or `Text` of react-native, becomes a binding: the view updates with no render.
 *      <Text>{count.value}</Text>                 ->  <Text>{count}</Text>               (a signal it can see)
 *      <Text>{item.value}</Text>                  ->  <Text>{_loomR.read(item)}</Text>    (the signal, or plain `.value`)
 *      <Text>{count.value * 2}</Text>             ->  <Text>{_loomR.derive(() => count.value * 2)}</Text>
 *      <View style={{opacity: fade.value}} />     ->  <View style={{opacity: fade}} />
 *      <Text>{app.user.name}</Text>               ->  <Text>{_loomR.derive(() => app.user.name)}</Text>  (a store)
 *    `derive` evaluates once: an expression that read a signal is a computed value the host binds, one that read none
 *    is its plain value, so a `.value` that is not a signal's behaves exactly as written. Only the leaves of a literal
 *    style object or array are rewritten; a read that builds elements, picks a style object, or goes to another
 *    component is left to the render (2). A store part passed to a library component (one imported from a package,
 *    such as a FlatList's `data`) is passed as `_loomR.snapshot(part)`: an immutable copy whose identity changes when
 *    anything inside it changes, which is what such components compare. An app component gets the store itself.
 *
 * 2. A component (a capitalised function with JSX) or a hook (`use*`) whose body still reads a signal or a store, or
 *    reads a member of something it was handed (a prop, a context value: it may be a store), gets one hook and a
 *    `finally`:
 *      function Profile() { const _t = _loomR.track(); try { ...body... } finally { _t.end(); } }
 *    Every signal read while the body runs subscribes the component, so a write renders it again, as React state
 *    would. Reads in handlers, effects and callbacks are not render reads and subscribe nothing.
 *
 * In development every rewrite is reported to the Loom devtools (`_loomR.report`, the Compiler tab), each with its
 * file:line, the code, and what it became, including the reads left to a render and why.
 */
const fs = require('fs');
const nodePath = require('path');

const PACKAGE = 'react-native-loom';
// The same API under its alias path (the renderer's own module): a file may import either.
const SOURCES = new Set([PACKAGE, 'react-native/Libraries/Loom']);
// Factory -> what the binding it initialises holds.
const FACTORIES = {
  signal: 'signal',
  computed: 'signal',
  useLoomSignal: 'signal',
  useLoomComputed: 'signal',
  createStore: 'store',
  useLoomStore: 'store',
};
// Callbacks that do not run while the component renders: a read in them is not a render read.
const NOT_RENDER_CALLBACKS = new Set([
  'useEffect', 'useLayoutEffect', 'useInsertionEffect', 'useCallback', 'useImperativeHandle', 'useLoomEffect',
  'useLoomLayoutEffect', 'useLoomMount', 'useLoomComputed', 'computed', 'effect', 'batch', 'untracked', 'setTimeout', 'setInterval',
  'requestAnimationFrame', 'queueMicrotask',
]);
// Reanimated and worklets: their callbacks run on the UI runtime or when a shared value changes, never during the
// render, and a shared value's `.value` is not Loom state.
const WORKLET_CALLBACKS = new Set([
  'useAnimatedStyle', 'useAnimatedProps', 'useDerivedValue', 'useAnimatedReaction', 'useAnimatedScrollHandler',
  'useAnimatedGestureHandler', 'useFrameCallback', 'useWorkletCallback', 'runOnUI', 'runOnJS', 'scheduleOnUI',
  'scheduleOnRN', 'withTiming', 'withSpring', 'withDecay', 'withDelay', 'withSequence', 'withRepeat',
]);
const SHARED_VALUE_FACTORIES = new Set(['useSharedValue', 'useDerivedValue', 'makeMutable', 'useScrollViewOffset', 'useScrollOffset']);
const COMPONENT_WRAPPERS = new Set(['memo', 'forwardRef', 'loomComponent']);
const HOSTS = new Set(['View', 'Text']);
const SOURCE_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js'];
const PLATFORMS = ['', '.native', '.ios', '.android'];
const CODE_MAX = 80;

// file -> {mtime, names: Map(name -> kind)}: what a module exports as signals and stores.
const exportCache = new Map();

module.exports = function reactiveFeature(api) {
  const t = api.types;
  const development = api.env() !== 'production';
  const parser = require('@babel/parser');

  // ---- what the file can see -------------------------------------------------------------------

  function importedName(spec) {
    return spec.imported.name || spec.imported.value;
  }

  /** `signal` / `store` for `const x = signal(...)` (or any factory) imported from react-native-loom in `ast`. */
  function factoryKind(init, loomLocals) {
    if (!t.isCallExpression(init) || !t.isIdentifier(init.callee)) {
      return null;
    }
    const imported = loomLocals.get(init.callee.name);
    return imported !== undefined && FACTORIES[imported] !== undefined ? FACTORIES[imported] : null;
  }

  function resolveModule(fromFile, request) {
    const base = nodePath.resolve(nodePath.dirname(fromFile), request);
    const candidates = [];
    for (const ext of SOURCE_EXTENSIONS) {
      for (const platform of PLATFORMS) {
        candidates.push(base + platform + ext, nodePath.join(base, 'index' + platform + ext));
      }
    }
    candidates.unshift(base);
    for (const file of candidates) {
      try {
        if (fs.statSync(file).isFile()) {
          return file;
        }
      } catch (error) {
        // next candidate
      }
    }
    return null;
  }

  /** The signals and stores a module exports (`export const app = createStore(...)`, `export {cart}`). */
  function exportsOf(file) {
    let mtime;
    try {
      mtime = fs.statSync(file).mtimeMs;
    } catch (error) {
      return new Map();
    }
    const cached = exportCache.get(file);
    if (cached !== undefined && cached.mtime === mtime) {
      return cached.names;
    }
    const names = new Map();
    let ast = null;
    try {
      const source = fs.readFileSync(file, 'utf8');
      if (source.indexOf(PACKAGE) !== -1 || source.indexOf('react-native/Libraries/Loom') !== -1) {
        ast = parser.parse(source, {sourceType: 'module', plugins: /\.tsx?$/.test(file) ? ['jsx', 'typescript'] : ['jsx', 'flow']});
      }
    } catch (error) {
      ast = null;
    }
    if (ast !== null) {
      const loomLocals = new Map();
      const locals = new Map();
      for (const statement of ast.program.body) {
        if (t.isImportDeclaration(statement) && SOURCES.has(statement.source.value)) {
          for (const spec of statement.specifiers) {
            if (t.isImportSpecifier(spec)) {
              loomLocals.set(spec.local.name, importedName(spec));
            }
          }
        }
      }
      const collect = (declaration, exported) => {
        if (!t.isVariableDeclaration(declaration)) {
          return;
        }
        for (const declarator of declaration.declarations) {
          const kind = t.isIdentifier(declarator.id) ? factoryKind(declarator.init, loomLocals) : null;
          if (kind !== null) {
            locals.set(declarator.id.name, kind);
            if (exported) {
              names.set(declarator.id.name, kind);
            }
          }
        }
      };
      for (const statement of ast.program.body) {
        if (t.isExportNamedDeclaration(statement) && statement.declaration != null) {
          collect(statement.declaration, true);
        } else {
          collect(statement, false);
        }
      }
      for (const statement of ast.program.body) {
        if (t.isExportNamedDeclaration(statement) && statement.declaration == null && statement.source == null) {
          for (const spec of statement.specifiers) {
            if (t.isExportSpecifier(spec) && locals.has(spec.local.name)) {
              names.set(spec.exported.name || spec.exported.value, locals.get(spec.local.name));
            }
          }
        }
      }
    }
    exportCache.set(file, {mtime, names});
    return names;
  }

  /** binding -> 'signal' | 'store' for every name in the file that holds one. Null when the file uses no Loom state. */
  function knownBindings(program, filename) {
    const known = new Map();
    let usesLoom = false;
    let importSource = PACKAGE;
    const loomLocals = new Map();
    for (const statement of program.get('body')) {
      if (!statement.isImportDeclaration()) {
        continue;
      }
      const source = statement.node.source.value;
      if (SOURCES.has(source)) {
        usesLoom = true;
        importSource = source; // the helpers come from the path the file already uses
        for (const spec of statement.node.specifiers) {
          if (t.isImportSpecifier(spec)) {
            loomLocals.set(spec.local.name, importedName(spec));
          }
        }
        continue;
      }
      if (filename == null || source[0] !== '.') {
        continue;
      }
      const file = resolveModule(filename, source);
      const exported = file !== null ? exportsOf(file) : null;
      if (exported === null || exported.size === 0) {
        continue;
      }
      for (const spec of statement.node.specifiers) {
        if (t.isImportSpecifier(spec) && exported.has(importedName(spec))) {
          usesLoom = true;
          const binding = program.scope.getBinding(spec.local.name);
          if (binding !== undefined) {
            known.set(binding, exported.get(importedName(spec)));
          }
        }
      }
    }
    if (!usesLoom) {
      return null;
    }
    known.importSource = importSource;
    program.traverse({
      VariableDeclarator(path) {
        const id = path.node.id;
        const init = path.node.init;
        if (!t.isIdentifier(id) || !t.isCallExpression(init) || !t.isIdentifier(init.callee)) {
          return;
        }
        const calleeBinding = path.scope.getBinding(init.callee.name);
        if (calleeBinding === undefined || calleeBinding.kind !== 'module') {
          return;
        }
        const imported = loomLocals.get(init.callee.name);
        const kind = imported !== undefined ? FACTORIES[imported] : undefined;
        if (kind !== undefined) {
          const binding = path.scope.getBinding(id.name);
          if (binding !== undefined && (binding.kind === 'const' || binding.kind === 'let' || binding.kind === 'var')) {
            known.set(binding, kind);
          }
        }
      },
    });
    return known;
  }

  // ---- reads -------------------------------------------------------------------------------------

  function isWriteTarget(path) {
    const parent = path.parentPath;
    return (
      (parent.isAssignmentExpression() && parent.node.left === path.node) ||
      (parent.isUpdateExpression() && parent.node.argument === path.node) ||
      (parent.isUnaryExpression({operator: 'delete'}) && parent.node.argument === path.node)
    );
  }

  function kindOf(ctx, path) {
    if (!path.isIdentifier()) {
      return null;
    }
    const binding = path.scope.getBinding(path.node.name);
    return binding !== undefined && ctx.known.has(binding) ? ctx.known.get(binding) : null;
  }

  function rootOf(path) {
    let current = path;
    while (current.isMemberExpression() || current.isOptionalMemberExpression()) {
      current = current.get('object');
    }
    return current;
  }

  /** `x` holds a Reanimated shared value: a binding initialised by `useSharedValue(...)` and the like. */
  function isSharedValue(path) {
    if (!path.isIdentifier()) {
      return false;
    }
    const binding = path.scope.getBinding(path.node.name);
    const init = binding !== undefined && binding.path.isVariableDeclarator() ? binding.path.node.init : null;
    return t.isCallExpression(init) && SHARED_VALUE_FACTORIES.has(calleeName({node: init}));
  }

  /** A read the compiler tracks: `x.value` (not a write, not a shared value), or any member read on a store. */
  function isTrackedRead(ctx, path) {
    if (!path.isMemberExpression() && !path.isOptionalMemberExpression()) {
      return false;
    }
    if (isWriteTarget(path)) {
      return false;
    }
    if (!path.node.computed && t.isIdentifier(path.node.property, {name: 'value'})) {
      return !isSharedValue(path.get('object'));
    }
    return kindOf(ctx, rootOf(path)) === 'store';
  }

  function calleeName(call) {
    const callee = call.node.callee;
    if (t.isIdentifier(callee)) {
      return callee.name;
    }
    if (t.isMemberExpression(callee) && !callee.computed && t.isIdentifier(callee.property)) {
      return callee.property.name;
    }
    return null;
  }

  /** A function that does not run while the component renders: a handler prop, an effect, a callback hook, a timer. */
  function runsOutsideRender(fn) {
    const parent = fn.parentPath;
    if (parent.isJSXExpressionContainer() && parent.parentPath.isJSXAttribute()) {
      const name = parent.parentPath.node.name.name;
      return typeof name === 'string' && (/^on[A-Z]/.test(name) || name === 'ref');
    }
    if (parent.isCallExpression() && parent.node.callee !== fn.node) {
      const name = calleeName(parent);
      if (name !== null && (NOT_RENDER_CALLBACKS.has(name) || WORKLET_CALLBACKS.has(name) || name === 'derive')) {
        return true;
      }
    }
    // A worklet (`'worklet'` directive) runs on the UI runtime.
    const body = fn.node.body;
    return t.isBlockStatement(body) && body.directives.some(d => d.value.value === 'worklet');
  }

  /**
   * A member read on something the component was handed (a prop, or a context value): it may be a store, which the
   * compiler cannot see here. A component that reads one is tracked, so a store passed in props renders it on change;
   * a plain prop costs the tracking hook and nothing else.
   */
  function isHandedRead(path) {
    if ((!path.isMemberExpression() && !path.isOptionalMemberExpression()) || isWriteTarget(path)) {
      return false;
    }
    const root = rootOf(path);
    if (!root.isIdentifier()) {
      return false;
    }
    const binding = root.scope.getBinding(root.node.name);
    if (binding === undefined) {
      return false;
    }
    if (binding.kind === 'param') {
      return true;
    }
    const init = binding.path.isVariableDeclarator() ? binding.path.node.init : null;
    return t.isCallExpression(init) && calleeName({node: init}) === 'useContext';
  }

  /** Whether `path` (or anything in it) reads a signal or a store. `everyFunction`: skip all nested functions. */
  function reads(ctx, path, everyFunction, handed) {
    const tracked = inner => isTrackedRead(ctx, inner) || (handed === true && isHandedRead(inner));
    if (tracked(path)) {
      return true;
    }
    let found = false;
    path.traverse({
      Function(inner) {
        if (everyFunction || runsOutsideRender(inner)) {
          inner.skip();
        }
      },
      'MemberExpression|OptionalMemberExpression'(inner) {
        if (!found && tracked(inner)) {
          found = true;
          inner.stop();
        }
      },
    });
    return found;
  }

  function containsJSX(path) {
    if (path.isJSXElement() || path.isJSXFragment()) {
      return true;
    }
    let found = false;
    path.traverse({
      'JSXElement|JSXFragment'(inner) {
        found = true;
        inner.stop();
      },
    });
    return found;
  }

  // ---- reporting ---------------------------------------------------------------------------------

  function placeOf(ctx, node) {
    return ctx.file + ':' + (node.loc ? node.loc.start.line : 0);
  }

  function codeOf(ctx, node) {
    let code = typeof node.start === 'number' && ctx.code != null ? ctx.code.slice(node.start, node.end) : '';
    code = code.replace(/\s+/g, ' ');
    return code.length > CODE_MAX ? code.slice(0, CODE_MAX - 3) + '...' : code;
  }

  function report(ctx, kind, node, extra) {
    if (development) {
      ctx.entries.push({kind, place: placeOf(ctx, node), code: codeOf(ctx, node), ...extra});
    }
  }

  function runtime(ctx) {
    if (ctx.local === null) {
      ctx.local = ctx.program.scope.generateUid('loomR'); // named only in a file it rewrites
    }
    return t.identifier(ctx.local);
  }

  // ---- 1. JSX reads on View / Text become bindings -----------------------------------------------

  function hostOf(element) {
    const name = element.node.openingElement.name;
    if (!t.isJSXIdentifier(name)) {
      return null;
    }
    const binding = element.scope.getBinding(name.name);
    if (binding === undefined || binding.kind !== 'module' || !binding.path.isImportSpecifier()) {
      return null;
    }
    const spec = binding.path;
    const imported = importedName(spec.node);
    if (SOURCES.has(spec.parent.source.value) && imported === 'LoomShell') {
      return 'View'; // a View that passes its props through
    }
    if (spec.parent.source.value !== 'react-native') {
      return null;
    }
    return HOSTS.has(imported) ? imported : null;
  }

  /** A component imported from a package (not this file, not a relative import): it compares props by identity. */
  function isLibraryComponent(element) {
    let name = element.node.openingElement.name;
    while (t.isJSXMemberExpression(name)) {
      name = name.object;
    }
    if (!t.isJSXIdentifier(name)) {
      return false;
    }
    const binding = element.scope.getBinding(name.name);
    if (binding === undefined || binding.kind !== 'module') {
      return false;
    }
    const declaration = binding.path.parentPath;
    return declaration.isImportDeclaration() && declaration.node.source.value[0] !== '.';
  }

  /** A store part read: a store, or a member chain on one, with no call in it. */
  function isStorePart(ctx, path) {
    let current = path;
    while (current.isMemberExpression() || current.isOptionalMemberExpression()) {
      current = current.get('object');
    }
    return kindOf(ctx, current) === 'store';
  }

  function componentNameOf(element) {
    const name = element.node.openingElement.name;
    if (t.isJSXIdentifier(name)) {
      return name.name;
    }
    if (t.isJSXMemberExpression(name)) {
      return 'a component';
    }
    return 'an element';
  }

  /** A host prop or text value that reads Loom state: the signal itself, or a computed value of the expression. */
  function bindLeaf(ctx, path) {
    const node = path.node;
    if (t.isMemberExpression(node) && !node.computed && t.isIdentifier(node.property, {name: 'value'})) {
      const object = path.get('object');
      if (!reads(ctx, object, true)) {
        report(ctx, 'bind', node);
        if (kindOf(ctx, object) === 'signal') {
          path.replaceWith(object.node);
        } else {
          path.replaceWith(t.callExpression(t.memberExpression(runtime(ctx), t.identifier('read')), [object.node]));
        }
        return;
      }
    }
    report(ctx, 'derive', node);
    const args = [t.arrowFunctionExpression([], node)];
    if (development) {
      args.push(t.objectExpression([
        t.objectProperty(t.identifier('name'), t.stringLiteral(codeOf(ctx, node))),
        t.objectProperty(t.identifier('source'), t.stringLiteral(placeOf(ctx, node))),
      ]));
    }
    path.replaceWith(t.callExpression(t.memberExpression(runtime(ctx), t.identifier('derive')), args));
    path.skip();
  }

  function leaveToRender(ctx, path, reason) {
    report(ctx, 'render', path.node, {reason});
  }

  function rewriteValue(ctx, path) {
    if (path.isFunction() || path.isJSXElement() || path.isJSXFragment() || !reads(ctx, path, true)) {
      if (!path.isFunction() && !path.isJSXElement() && !path.isJSXFragment() && reads(ctx, path, false) && containsJSX(path)) {
        leaveToRender(ctx, path, 'it builds elements');
      }
      return;
    }
    if (containsJSX(path)) {
      leaveToRender(ctx, path, 'it builds elements');
      return;
    }
    bindLeaf(ctx, path);
  }

  /** A style: the leaves of literal objects and arrays are bound; anything else that reads is left to the render. */
  function rewriteStyle(ctx, path) {
    if (path.isObjectExpression()) {
      for (const property of path.get('properties')) {
        if (property.isObjectProperty()) {
          rewriteStyleValue(ctx, property.get('value'));
        } else if (reads(ctx, property, true)) {
          leaveToRender(ctx, property, 'a spread style');
        }
      }
      return;
    }
    if (path.isArrayExpression()) {
      for (const element of path.get('elements')) {
        if (element.node === null) {
          continue;
        }
        if (element.isObjectExpression() || element.isArrayExpression()) {
          rewriteStyle(ctx, element);
        } else if (reads(ctx, element, true)) {
          leaveToRender(ctx, element, 'a style entry that is not a literal object');
        }
      }
      return;
    }
    if (reads(ctx, path, true)) {
      leaveToRender(ctx, path, 'a style that is not a literal object');
    }
  }

  function rewriteStyleValue(ctx, path) {
    if (path.isObjectExpression() || path.isArrayExpression()) {
      rewriteStyle(ctx, path); // transform: [{scale: s.value}], shadowOffset: {width: w.value}
      return;
    }
    rewriteValue(ctx, path);
  }

  function rewriteElement(ctx, element) {
    const host = hostOf(element);
    for (const attribute of element.get('openingElement.attributes')) {
      if (!attribute.isJSXAttribute()) {
        if (reads(ctx, attribute, true)) {
          leaveToRender(ctx, attribute, 'a spread prop');
        }
        continue;
      }
      const name = attribute.node.name.name;
      const value = attribute.get('value');
      if (!value.isJSXExpressionContainer() || value.get('expression').isJSXEmptyExpression()) {
        continue;
      }
      const expression = value.get('expression');
      if (typeof name !== 'string' || /^on[A-Z]/.test(name) || name === 'ref' || name === 'key' || name === 'children') {
        continue;
      }
      if (host === null) {
        if (isStorePart(ctx, expression) && isLibraryComponent(element)) {
          report(ctx, 'snapshot', expression.node, {reason: 'a store part passed to <' + componentNameOf(element) + '>'});
          expression.replaceWith(t.callExpression(t.memberExpression(runtime(ctx), t.identifier('snapshot')), [expression.node]));
          expression.skip();
        } else if (!expression.isFunction() && reads(ctx, expression, true)) {
          leaveToRender(ctx, expression, 'passed to <' + componentNameOf(element) + '>, which is not a View or Text');
        }
        continue;
      }
      if (name === 'style') {
        rewriteStyle(ctx, expression);
      } else {
        rewriteValue(ctx, expression);
      }
    }
    if (host !== 'Text') {
      return;
    }
    for (const child of element.get('children')) {
      if (child.isJSXExpressionContainer() && !child.get('expression').isJSXEmptyExpression()) {
        rewriteValue(ctx, child.get('expression'));
      }
    }
  }

  // ---- 2. bodies that read Loom state re-render on it --------------------------------------------

  function functionName(fn) {
    if (fn.node.id != null) {
      return fn.node.id.name;
    }
    let current = fn.parentPath;
    while (current.isCallExpression() && COMPONENT_WRAPPERS.has(calleeName(current))) {
      current = current.parentPath;
    }
    if (current.isVariableDeclarator() && t.isIdentifier(current.node.id)) {
      return current.node.id.name;
    }
    if (current.isExportDefaultDeclaration()) {
      return 'default';
    }
    return null;
  }

  function isComponentOrHook(fn, name) {
    if (name === null || fn.parentPath.isClassBody() || fn.isClassMethod() || fn.isObjectMethod()) {
      return false;
    }
    if (/^use[A-Z0-9]/.test(name)) {
      return true;
    }
    return (/^[A-Z]/.test(name) || name === 'default') && containsJSX(fn.get('body'));
  }

  function injectTracking(ctx, fn, name) {
    report(ctx, 'track', fn.node, {component: name, code: name});
    const tracker = fn.scope.generateUidIdentifier('loomTrack');
    const args = development ? [t.stringLiteral(name), t.stringLiteral(placeOf(ctx, fn.node))] : [];
    const begin = t.variableDeclaration('const', [
      t.variableDeclarator(tracker, t.callExpression(t.memberExpression(runtime(ctx), t.identifier('track')), args)),
    ]);
    const end = t.expressionStatement(t.callExpression(t.memberExpression(tracker, t.identifier('end')), []));
    const body = fn.node.body;
    const block = t.isBlockStatement(body) ? body : t.blockStatement([t.returnStatement(body)]);
    const directives = block.directives || [];
    fn.get('body').replaceWith(
      t.blockStatement([begin, t.tryStatement(t.blockStatement(block.body), null, t.blockStatement([end]))], directives),
    );
  }

  // ---- the program -------------------------------------------------------------------------------

  return {
    programEnter(program, state) {
      const filename = state.file.opts.filename;
      const known = knownBindings(program, filename);
      if (known === null) {
        return;
      }
      const ctx = {
        known,
        file: (filename || 'unknown').split('/').slice(-2).join('/'),
        code: state.file.code,
        entries: [],
        local: null,
        program,
      };
      program.traverse({
        JSXElement(element) {
          rewriteElement(ctx, element);
        },
      });
      program.traverse({
        Function(fn) {
          const name = functionName(fn);
          if (!isComponentOrHook(fn, name)) {
            return;
          }
          if (reads(ctx, fn.get('body'), false, true)) {
            injectTracking(ctx, fn, name);
          }
        },
      });
      if (ctx.local === null) {
        return;
      }
      program.unshiftContainer(
        'body',
        t.importDeclaration([t.importSpecifier(t.identifier(ctx.local), t.identifier('__loom'))], t.stringLiteral(known.importSource)),
      );
      if (development && ctx.entries.length > 0) {
        program.pushContainer(
          'body',
          t.expressionStatement(
            t.callExpression(t.memberExpression(t.identifier(ctx.local), t.identifier('report')), [
              t.stringLiteral(ctx.file),
              t.valueToNode(ctx.entries),
            ]),
          ),
        );
      }
      program.scope.crawl();
    },
    programExit() {},
    jsxElement() {},
  };
};
