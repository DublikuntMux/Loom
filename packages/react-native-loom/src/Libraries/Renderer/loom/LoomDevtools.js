/**
 * The Loom development event stream: one ring buffer and a list of subscribers, written by the signal
 * core, the bindings, the hooks, the fold, the renderer and the snapshot code, read by every consumer
 * (the React Native DevTools panel, `<LoomDevOverlay />`, tests). It exists in development only: every
 * caller reaches it as `__DEV__ ? require('./LoomDevtools') : null` behind an `if (__DEV__)`, so a
 * production bundle drops the require, this module and its cost.
 *
 * Event: `{seq, t, type, ...data}`. Types:
 *   signal:create     {id, name, kind: 'signal'|'computed'|'derived'|'store', native}
 *                     (derived: a JSX expression the compiler bound, named by its code; store: a store field, by its path)
 *   signal:write      {id, name, old, new, stack?}             (stack only in verbose mode)
 *   computed:run      {id, name}
 *   effect:run        {name}
 *   binding:create    {signal, signalId, tag, path, mode: 'js'|'native', reason?}
 *   binding:dispose   {signal, tag, path}
 *   store:create      {name, place}
 *   render:track      {component, place}                        a compiled component that reads signals in its body
 *   render:signal     {component, place, cause}                 it rendered again because `cause` was written
 *   reactive:compiled {file, kind, place, code, component?, reason?}  what the compiler rewrote (development builds):
 *                     kind 'bind' (a signal read became the signal), 'derive' (an expression became a binding),
 *                     'track' (a body that reads signals re-renders on them), 'render' (a JSX read the compiler
 *                     left to a re-render, with the reason)
 *   fold:compiled     {type, place}
 *   fold:fallback     {reason, place}
 *   component:rerun   {component}   a loomComponent body ran again after mount
 *   list:values       {type, reason}   a LoomList row type the compiler could not bind natively: its cells render in JS
 *   commit            {ops, ms}
 *   snapshot:*        capture / refused / hydrate / mismatch / list
 *   warning           {key, message}
 */
'use strict';

const MAX_EVENTS = 2000;
const MAX_VALUE_LENGTH = 120;

const events = [];
const subscribers = new Set();
const warned = new Set();
let seq = 0;
let nextId = 0;
let verbose = false;

/** id -> {ref: WeakRef<signal>, name, kind, native, bindings: Map<key, info>} */
const registry = new Map();
const idOf = new WeakMap();
const counters = {commits: 0, ops: 0, commitMs: 0, signalRenders: 0};
/** name -> {ref, place}: the stores (their fields are signals in `registry`). */
const stores = new Map();
/** file -> entries the compiler reported for it (`reactiveCompiled`). */
const compiled = new Map();
/** tag -> WeakRef(instance), for highlighting a bound view. */
const instances = new Map();

function now() {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
}

function emit(type, data) {
  const event = {seq: ++seq, t: now(), type};
  if (data != null) {
    for (const key in data) {
      event[key] = data[key];
    }
  }
  events.push(event);
  if (events.length > MAX_EVENTS) {
    events.splice(0, events.length - MAX_EVENTS);
  }
  for (const subscriber of subscribers) {
    try {
      subscriber(event);
    } catch {
      // a consumer's failure must not break the app
    }
  }
  return event;
}

function subscribe(listener) {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}

function getEvents() {
  return events.slice();
}

function clear() {
  events.length = 0;
}

function setVerbose(value) {
  verbose = value === true;
}

function isVerbose() {
  return verbose;
}

/** A short, safe description of a value for the log and the lists. */
function show(value) {
  let text;
  try {
    if (typeof value === 'function') {
      text = 'fn ' + (value.name || '');
    } else if (typeof value === 'string') {
      text = JSON.stringify(value);
    } else if (value !== null && typeof value === 'object') {
      text = JSON.stringify(value);
    } else {
      text = String(value);
    }
  } catch {
    text = '[unprintable]';
  }
  if (text === undefined) {
    text = 'undefined';
  }
  return text.length > MAX_VALUE_LENGTH ? text.slice(0, MAX_VALUE_LENGTH) + '...' : text;
}

function warnOnce(key, message) {
  if (warned.has(key)) {
    return;
  }
  warned.add(key);
  emit('warning', {key, message});
  console.warn(message);
}

// ---- signals ----------------------------------------------------------------------------------

function signalCreated(source, node, kind) {
  const id = ++nextId;
  idOf.set(source, id);
  registry.set(id, {
    ref: typeof WeakRef === 'function' ? new WeakRef(source) : {deref: () => source},
    name: node.name,
    place: node.place,
    kind,
    native: source.native === true,
    bindings: new Map(),
  });
  emit('signal:create', {id, name: node.name, place: node.place, kind, native: source.native === true});
  return id;
}

function signalWritten(source, node, oldValue, newValue) {
  const data = {id: idOf.get(source), name: node.name, old: show(oldValue), new: show(newValue)};
  if (verbose) {
    data.stack = new Error().stack;
  }
  emit('signal:write', data);
}

function computedRan(source, node) {
  emit('computed:run', {id: idOf.get(source), name: node.name});
}

function effectRan(node) {
  emit('effect:run', {name: node.name});
}

// ---- bindings ---------------------------------------------------------------------------------

function bindingCreated(signal, instance, path, mode, reason) {
  const id = idOf.get(signal);
  const entry = id !== undefined ? registry.get(id) : undefined;
  const tag = instance.nativeTag;
  const info = {tag, path, mode, reason: reason || null};
  if (entry !== undefined) {
    entry.bindings.set(tag + ':' + path, info);
  }
  instances.set(tag, typeof WeakRef === 'function' ? new WeakRef(instance) : {deref: () => instance});
  emit('binding:create', {signal: signal.name, signalId: id, tag, path, mode, reason: info.reason});
}

function bindingDisposed(signal, instance, path) {
  const id = idOf.get(signal);
  const entry = id !== undefined ? registry.get(id) : undefined;
  if (entry !== undefined) {
    entry.bindings.delete(instance.nativeTag + ':' + path);
  }
  emit('binding:dispose', {signal: signal.name, tag: instance.nativeTag, path});
}

/** Development warning when a native signal binding has to use the JS path. Once per key and reason. */
function nativeFallback(signal, key, reason) {
  warnOnce(
    'native-fallback:' + key + ':' + reason,
    'Loom: the signal "' + (signal.name || 'unnamed') + '" is native but its binding of `' + key + '` runs on the JS ' +
      'path: ' + reason + '. Pass a value native can represent, or drop `native: true` for this signal.',
  );
}

// ---- hooks and fold ---------------------------------------------------------------------------

/** A compiled component or hook that reads signals in its body mounted (once per instance). */
function renderTracked(component, place) {
  emit('render:track', {component, place});
}

/** A compiled component rendered again because the signal `cause` was written. */
function signalRendered(component, place, cause) {
  counters.signalRenders++;
  emit('render:signal', {component, place, cause: cause != null ? cause : null});
}

function storeCreated(name, place, raw) {
  stores.set(name + (place !== undefined ? ' ' + place : ''), {
    name,
    place,
    ref: typeof WeakRef === 'function' ? new WeakRef(raw) : {deref: () => raw},
  });
  emit('store:create', {name, place});
}

/** The compiler's report for one module (react-native-loom/babel `reactive`, development builds): every rewrite. */
function reactiveCompiled(file, entries) {
  if (compiled.has(file)) {
    return; // a module evaluates once; Fast Refresh replaces the entries
  }
  compiled.set(file, entries);
  for (let i = 0; i < entries.length; i++) {
    emit('reactive:compiled', {file, ...entries[i]});
  }
}

/** Every rewrite the compiler reported, by file. */
function listCompiled() {
  const out = [];
  for (const [file, entries] of compiled) {
    out.push({file, entries});
  }
  return out;
}

/** The live stores, each with its current value. */
function listStores() {
  const list = [];
  for (const [key, entry] of stores) {
    const raw = entry.ref.deref();
    if (raw === undefined) {
      stores.delete(key);
      continue;
    }
    list.push({name: entry.name, place: entry.place, value: show(raw)});
  }
  return list;
}

const reran = new Set();
/** A `loomComponent` body ran again after its mount: one of its own hooks (React state, context, a tracked signal read) re-rendered it. */
function loomComponentRerun(name) {
  if (!reran.has(name)) {
    reran.add(name);
    emit('component:rerun', {component: name});
  }
}

// compiled: trees the plugin folded and the renderer used; fallback: trees the plugin left unfolded (with the reason);
// none: renders of a compiled tree that were not folded (the renderer is not folding, or a Text child was an element).
const foldCounts = {compiled: 0, fallback: 0, none: 0};
const compileFallbacks = {};

/** A compiled tree (`react-native-loom/babel`, LoomBlockRuntime.js) was used for the first time. */
function foldCompiled(type, place) {
  foldCounts.compiled++;
  if (place !== undefined) {
    console.info('[loom-fold] compiled: ' + place); // greppable: which trees fold on a screen
  }
  emit('fold:compiled', {type, place});
}

/** The plugin left a tree unfolded: why, and where (file:line). Logged once per place. */
function foldCompileFallback(reason, place) {
  const key = reason + ' ' + place;
  if (compileFallbacks[key] === undefined) {
    compileFallbacks[key] = true;
    foldCounts.fallback++;
    console.info('[loom-fold] compile fallback: ' + reason + ' (' + place + ')');
    emit('fold:fallback', {reason, place});
  }
}

/** A compiled tree rendered unfolded (counted once per render). */
function foldUnfolded() {
  foldCounts.none++;
}

// ---- renderer ---------------------------------------------------------------------------------

function committed(ops, ms) {
  counters.commits++;
  counters.ops += ops;
  counters.commitMs += ms;
  emit('commit', {ops, ms});
}

// ---- readers for the consumers ----------------------------------------------------------------

/** The live signals with their values, observers and bindings. `describe` comes from LoomSignals. */
function listSignals() {
  const {describeSignal} = require('./LoomSignals');
  const list = [];
  for (const [id, entry] of registry) {
    const source = entry.ref.deref();
    if (source === undefined) {
      registry.delete(id);
      continue;
    }
    const description = describeSignal(source);
    list.push({
      id,
      name: entry.name,
      place: entry.place,
      kind: entry.kind,
      native: entry.native,
      value: description.value,
      sources: description.sources,
      observers: description.observers,
      bindings: Array.from(entry.bindings.values()),
    });
  }
  return list;
}

function nativeSnapshots() {
  const ui = global.nativeFabricUIManager;
  if (ui != null && typeof ui.loomSnapshotList === 'function') {
    return ui.loomSnapshotList();
  }
  return null;
}

function deleteSnapshot(route) {
  const ui = global.nativeFabricUIManager;
  if (ui != null && typeof ui.loomSnapshotDelete === 'function') {
    ui.loomSnapshotDelete(route);
  }
}

function disableSnapshot(route) {
  const ui = global.nativeFabricUIManager;
  if (ui != null && typeof ui.loomSnapshotDisable === 'function') {
    ui.loomSnapshotDisable(route);
  }
}

/** The native per-commit totals (builds with profiling compiled in), or null. */
function nativeCommitStats() {
  const ui = global.nativeFabricUIManager;
  return ui != null && typeof ui.loomCommitStats === 'function' ? ui.loomCommitStats() : null;
}

/**
 * The React DevTools agent, connecting its backend first when only the Loom panel is open. In a React Native
 * DevTools session the backend (and with it `hook.reactDevtoolsAgent`) is created when the frontend first
 * opens the Components or Profiler panel; React Native's `DebuggingOverlayRegistry`, which draws the inspector
 * highlight, listens to that agent. Initializing the `react-devtools` domain ourselves is what opening the
 * panel does, so the highlight works without it.
 */
function devtoolsAgent() {
  const hook = global.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  if (hook == null) {
    return null;
  }
  if (hook.reactDevtoolsAgent == null) {
    const dispatcher = global.__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__;
    if (dispatcher != null && global[dispatcher.BINDING_NAME] != null) {
      try {
        dispatcher.initializeDomain('react-devtools');
      } catch {
        // no frontend to talk to
      }
    }
  }
  const agent = hook.reactDevtoolsAgent;
  return agent != null && typeof agent.emit === 'function' ? agent : null;
}

/**
 * Highlights the native view of a bound tag with the inspector highlight (`showNativeHighlight`, the event
 * the Components panel emits on hover). It takes a list of React DevTools instance handles; for Fabric
 * those are `{canonical: {publicInstance}}`. Returns false when there is nothing to highlight with.
 */
function highlight(tag) {
  const ref = instances.get(tag);
  const instance = ref !== undefined ? ref.deref() : undefined;
  const agent = instance !== undefined ? devtoolsAgent() : null;
  if (agent === null) {
    return false;
  }
  // The public instance is created lazily (the first ref or measure); the highlight needs it now.
  const publicInstance = require('./LoomHostConfig').getPublicInstance(instance);
  if (publicInstance == null) {
    return false;
  }
  // A span inside a paragraph (a nested Text, as in React Native's own shadow tree) has no frame of its own:
  // highlight the closest ancestor that has one.
  let target = publicInstance;
  for (let depth = 0; depth < 8 && target != null; depth++) {
    const rect = typeof target.getBoundingClientRect === 'function' ? target.getBoundingClientRect() : null;
    if (rect == null || rect.width > 0 || rect.height > 0) {
      break;
    }
    target = target.parentElement;
  }
  if (target == null) {
    return false;
  }
  agent.emit('showNativeHighlight', [{canonical: {publicInstance: target}}]);
  return true;
}

function unhighlight() {
  const hook = global.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  const agent = hook != null ? hook.reactDevtoolsAgent : null;
  if (agent != null && typeof agent.emit === 'function') {
    agent.emit('hideNativeHighlight');
  }
}

module.exports = {
  emit,
  subscribe,
  getEvents,
  clear,
  setVerbose,
  isVerbose,
  show,
  warnOnce,
  signalCreated,
  signalWritten,
  computedRan,
  effectRan,
  bindingCreated,
  bindingDisposed,
  nativeFallback,
  renderTracked,
  signalRendered,
  storeCreated,
  reactiveCompiled,
  listCompiled,
  listStores,
  loomComponentRerun,
  foldCompiled,
  foldUnfolded,
  foldCompileFallback,
  foldCounts,
  committed,
  listSignals,
  nativeSnapshots,
  deleteSnapshot,
  disableSnapshot,
  nativeCommitStats,
  highlight,
  unhighlight,
  counters,
};

require('./LoomDevtoolsPanel').connect(module.exports);
