/**
 * Signal bindings: a signal used as a prop value, in a flat `style` object, or as a text child
 * updates its host view directly, without a React render.
 *
 *   <View style={{opacity: fade}} />
 *   <Text>{title}</Text>
 *
 * At create (and at every later props resolve) each bound path is subscribed. A write rewrites the
 * one path into the commit buffer with `writeUpdate` and schedules a microtask commit; React's own
 * commit flushes the same buffer, and the microtask is a no-op when nothing is left. The tree keeps
 * the resolved value of every bound path, so React's normal update diff never fights the binding
 * (single ownership).
 *
 * With `signal(v, {native: true})` any prop the view config knows skips the JS commit: the value is
 * processed exactly as the commit buffer would write it and `loomSignalSet` hands it to the native
 * signal table (`LoomSignalTable`), which patches the view (paint keys directly, layout keys through
 * a native commit, a text child through the raw text node). The tree keeps the value it was created
 * with. Only a value native cannot represent (a function, a host object, a platform colour) takes
 * the JS path.
 *
 * A signal nested in a style value (`transform: [{scale: sig}]`, `shadowOffset: {width: sig}`) binds
 * the style key: on a change JS rebuilds that one array or object and writes the key.
 *
 * `LoomSignalText` is the host element a signal child becomes. Its instance is the raw text node itself
 * (a `TextInstance` that carries the binding), so a value change is one `OP_TEXT` op and a bound text costs
 * one node, not a view plus a text.
 */
'use strict';

const {OP_TEXT, sideIndex, writeUpdate, writeOp, hasOps, commit, styleTable, processValue} = require('./LoomBuffer');
const {allocateTags, getType, Instance, TextInstance} = require('./LoomTypes');
const {processColor} = require('./LoomRNContract');
const {isSignal, isSignalsUsed, subscribeBound, observeWith, unobserve} = require('./LoomSignals');

// Development only (LoomDevtools.js); production bundles drop the require.
const Devtools = __DEV__ ? require('./LoomDevtools') : null;

const scheduleMicrotask =
  typeof queueMicrotask === 'function' ? queueMicrotask : fn => Promise.resolve().then(fn);

/**
 * The value a signal holds, with any signal held inside it unwrapped. A signal of a signal (a state
 * signal passed as a prop to a `loomComponent`) must never reach native as an object.
 */
function plainValue(value) {
  let current = value;
  while (isSignal(current)) {
    current = current.peek();
  }
  return current;
}

function containerTagOf(container) {
  return typeof container === 'number' ? container : container.containerTag;
}

// The native signal table, when this build has one. Read once, after the binding exists.
let nativeRead = false;
let nativeSet = null;
let nativeSetMany = null;
let nativeBind = null;
let nativeUnbind = null;

function nativeCapabilities() {
  if (!nativeRead) {
    const ui = global.nativeFabricUIManager;
    if (ui == null) {
      return false; // asked before the binding installed: ask again next time
    }
    nativeRead = true;
    if (typeof ui.loomSignalSet === 'function') {
      nativeSet = ui.loomSignalSet;
      nativeSetMany = typeof ui.loomSignalSetMany === 'function' ? ui.loomSignalSetMany : null;
      nativeBind = ui.loomSignalBind;
      nativeUnbind = ui.loomSignalUnbind;
    }
  }
  return nativeSet !== null;
}

/** A value `signalValueFromJs` can convert: primitives, and arrays and plain objects of them. */
function representable(value, depth) {
  switch (typeof value) {
    case 'number':
    case 'string':
    case 'boolean':
      return true;
    case 'object': {
      if (value === null) {
        return true;
      }
      if (depth > 4) {
        return false;
      }
      if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
          if (!representable(value[i], depth + 1)) {
            return false;
          }
        }
        return true;
      }
      const proto = Object.getPrototypeOf(value);
      if (proto !== Object.prototype && proto !== null) {
        return false; // a host object or class instance
      }
      for (const key in value) {
        if (!representable(value[key], depth + 1)) {
          return false;
        }
      }
      return true;
    }
    default:
      return false; // a function, symbol or undefined
  }
}

/**
 * The value the native table takes for `key`, or undefined when it cannot take this one. It is the
 * form the commit buffer writes: the attribute's own `process` (a colour is the processed integer,
 * never the string `'red'`; a transform is whatever `processTransform` gives). A key the view config
 * does not know, a platform colour (an object that must be resolved per view) and anything
 * `signalValueFromJs` cannot convert stay on the JS path.
 */
function nativeValue(instance, key, isStyle, value) {
  const type = instance.type;
  let process;
  if (isStyle) {
    if (styleTable.attrs[key] === undefined) {
      return undefined;
    }
    process = styleTable.process[key];
  } else {
    if (type.attrs[key] === undefined) {
      return undefined;
    }
    process = type.process !== null ? type.process[key] : undefined;
  }
  if (value == null) {
    return null; // a reset
  }
  let processed = value;
  if (process !== undefined && typeof value !== 'function') {
    processed = processValue(process, value);
    if (typeof processed !== 'number' && processed != null && isColorProcess(process)) {
      return undefined;
    }
  }
  return representable(processed, 0) ? processed : undefined;
}

function isColorProcess(process) {
  return process === processColor;
}

/** Development only: why a native signal's binding of `key` has to use the JS path. */
function fallbackReason(instance, key, isStyle, value, nested) {
  if (nested) {
    return 'it is nested in a style value (`transform`, `shadowOffset`), which JS rebuilds';
  }
  if (nativeCapabilities() !== true) {
    return 'this build has no native signal table';
  }
  const known = isStyle ? styleTable.attrs[key] !== undefined : instance.type.attrs[key] !== undefined;
  if (!known) {
    return 'the view config does not know `' + key + '`';
  }
  if (typeof value === 'function') {
    return 'its value is a function';
  }
  const process = isStyle ? styleTable.process[key] : instance.type.process !== null ? instance.type.process[key] : undefined;
  if (isColorProcess(process)) {
    return 'its value is a platform color, which is resolved per view';
  }
  return 'its value is a host object or another value native cannot represent';
}

// Native sets are coalesced per (container, signal) and sent once per microtask: N bindings of one signal
// each get the new value from their own subscription, but the native table fans one value out to all of
// them, so one `loomSignalSet` is all it takes (200 bindings used to mean 200 worker jobs per write).
const pendingNativeSets = new Map();

// The writer (instance, binding, value) lets a React commit in the same tick take the value through its own
// buffer instead (`foldNativeSets`).
// The entry the last set went to: the bindings of one signal queue back to back, so most sets skip the lookup.
let lastSet = null;

function queueNativeSet(container, signalId, value, instance, binding) {
  const tag = containerTagOf(container);
  let entry = lastSet;
  if (entry === null || entry.signalId !== signalId || entry.tag !== tag) {
    const key = tag + ':' + signalId;
    entry = pendingNativeSets.get(key);
    if (entry === undefined) {
      entry = {tag, signalId, value, writers: [], foldable: true};
      pendingNativeSets.set(key, entry);
    }
    lastSet = entry;
  }
  entry.value = value;
  if (instance !== undefined) {
    entry.writers.push(instance, binding, value);
  } else {
    entry.foldable = false;
  }
  scheduleFlush();
}

/**
 * React is committing a tick in which native signals were also written: their new values go in the commit
 * buffer (one `loomCommit`, one native batch) instead of a native set of their own (a second batch, and
 * a second UI thread hop). Called with ops pending, so it adds nothing to a commit that was not going.
 */
function foldNativeSets(container) {
  if (pendingNativeSets.size === 0) {
    return;
  }
  const tag = containerTagOf(container);
  for (const [key, entry] of pendingNativeSets) {
    if (entry.tag !== tag || entry.foldable === false) {
      continue;
    }
    const writers = entry.writers;
    pendingNativeSets.delete(key);
    if (lastSet === entry) {
      lastSet = null;
    }
    for (let i = 0; i < writers.length; i += 3) {
      const binding = writers[i + 1];
      if (binding.key === 'text' && binding.path === 'signal') {
        binding.pinned = writers[i + 2];
        writeTextOp(writers[i], writers[i + 2]);
      } else {
        binding.pinned = plainValue(writers[i + 2]);
        writeBound(writers[i], binding, writers[i + 2]);
      }
    }
  }
}

function flushNativeSets() {
  const sets = Array.from(pendingNativeSets.values());
  pendingNativeSets.clear();
  lastSet = null;
  encodedFor = undefined; // a later type may teach the style table a key: encode afresh next tick
  encodedKey = null;
  if (nativeSet === null) {
    return;
  }
  if (nativeSetMany === null) {
    for (let i = 0; i < sets.length; i++) {
      nativeSet(sets[i].tag, sets[i].signalId, sets[i].value);
    }
    return;
  }
  // Every signal written this tick, per surface, in one call: native applies them as one batch.
  const byContainer = new Map();
  for (let i = 0; i < sets.length; i++) {
    let flat = byContainer.get(sets[i].tag);
    if (flat === undefined) {
      flat = [];
      byContainer.set(sets[i].tag, flat);
    }
    flat.push(sets[i].signalId, sets[i].value);
  }
  for (const [tag, flat] of byContainer) {
    nativeSetMany(tag, flat);
  }
}

/** True when this path can skip the commit: an opt-in signal, a native table, a value native takes. */
function useNative(instance, signal, key, isStyle, value) {
  if (signal.native !== true || typeof signal.signalId !== 'number' || nativeCapabilities() !== true) {
    return false;
  }
  return nativeValue(instance, key, isStyle, value) !== undefined;
}

// Bound commits are collected per container and flushed once per tick, after any React render queued
// in that tick: React's own commit flushes the same buffer (`resetAfterCommit`), so a write that comes
// with a render (a parent re-rendering for its own reasons) costs one `loomCommit`, not two. The flush
// waits two microtask hops, so React's root scheduling microtask (queued by a `setState` before or after
// our write) has queued its render task first, then runs as a Normal-priority task behind it. With no
// React work pending it is a flush of exactly the bound ops, one task later than a microtask would be.
const pendingContainers = new Set();
let commitScheduled = false;
let Scheduler = null;

function scheduleBoundCommit(container) {
  if (container == null) {
    return;
  }
  pendingContainers.add(container);
  if (commitScheduled === true) {
    return;
  }
  commitScheduled = true;
  scheduleMicrotask(hopBoundCommit);
}

function scheduleFlush() {
  if (commitScheduled === true) {
    return;
  }
  commitScheduled = true;
  scheduleMicrotask(hopBoundCommit);
}

// The second hop: a `setState` made after our write queued React's root scheduling microtask behind ours.
function hopBoundCommit() {
  scheduleMicrotask(queueBoundCommitTask);
}

function queueBoundCommitTask() {
  if (Scheduler === null) {
    Scheduler = require('scheduler');
  }
  Scheduler.unstable_scheduleCallback(Scheduler.unstable_NormalPriority, flushBoundCommits);
}

function flushBoundCommits() {
  commitScheduled = false;
  const containers = Array.from(pendingContainers);
  pendingContainers.clear();
  for (let i = 0; i < containers.length; i++) {
    if (!hasOps()) {
      // React's own commit already flushed the shared buffer.
      break;
    }
    commit(containerTagOf(containers[i]));
  }
  flushNativeSets();
}

function findBinding(bindings, path) {
  if (bindings == null) {
    return null;
  }
  for (let i = 0; i < bindings.length; i++) {
    if (bindings[i].path === path) {
      return bindings[i];
    }
  }
  return null;
}

/**
 * A style path: `style.key` (a plain object) or `style[2].key` (a layer of a style array). Null for a
 * top-level prop.
 */
function parseStylePath(path) {
  if (path.slice(0, 6) === 'style.') {
    return {layer: -1, key: path.slice(6)};
  }
  if (path.slice(0, 6) === 'style[') {
    const close = path.indexOf('].');
    if (close === -1) {
      return null;
    }
    return {layer: Number(path.slice(6, close)), key: path.slice(close + 2)};
  }
  return null;
}

/** Writes one resolved path into the props copy `resolveProps` is building. */
function writeResolved(state, path, value) {
  const at = parseStylePath(path);
  if (state.resolved === state.props) {
    state.resolved = {...state.props};
  }
  if (at === null) {
    state.resolved[path] = value;
    return;
  }
  if (at.layer < 0) {
    if (state.style === null) {
      state.style = {...state.props.style};
    }
    state.resolved.style = state.style;
    state.style[at.key] = value;
    return;
  }
  if (state.style === null) {
    state.style = state.props.style.slice();
    state.layers = []; // the copied layers, by layer index
  }
  state.resolved.style = state.style;
  let layer = state.layers[at.layer];
  if (layer === undefined) {
    layer = {...state.style[at.layer]};
    state.style[at.layer] = layer;
    state.layers[at.layer] = layer;
  }
  layer[at.key] = value;
}

/** Replaces every signal inside an array or plain object with its value, copying only what contains one. */
function resolveNested(value) {
  if (isSignal(value)) {
    return plainValue(value);
  }
  if (Array.isArray(value)) {
    return value.map(resolveNested);
  }
  if (value !== null && typeof value === 'object') {
    const copy = {};
    for (const key in value) {
      copy[key] = resolveNested(value[key]);
    }
    return copy;
  }
  return value;
}

/**
 * The signals nested inside a style value, as `[path, signal]` pairs: `transform[0].scale`. Looks
 * three levels down, which covers `transform`, `shadowOffset` and the like.
 */
function collectNested(value, prefix, depth, found) {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const item = value[i];
      if (isSignal(item)) {
        found.push([prefix + '[' + i + ']', item]);
      } else if (depth < 3 && item !== null && typeof item === 'object') {
        collectNested(item, prefix + '[' + i + ']', depth + 1, found);
      }
    }
  } else {
    for (const key in value) {
      const item = value[key];
      if (isSignal(item)) {
        found.push([prefix + '.' + key, item]);
      } else if (depth < 3 && item !== null && typeof item === 'object') {
        collectNested(item, prefix + '.' + key, depth + 1, found);
      }
    }
  }
  return found;
}

function bindInstance(instance, state, path, key, signal, value, nested) {
  if (state.next === null) {
    state.next = [];
  }
  const isStyle = parseStylePath(nested === null ? path : nested.base) !== null;
  const previous = findBinding(instance.bindings, path);
  if (previous !== null && previous.signal === signal) {
    state.next.push(previous);
    if (nested !== null) {
      previous.original = nested.original; // the element is new on every render; the signals are the same
    } else if (previous.native === true) {
      // Native owns the key: the tree keeps the value it was created with.
      writeResolved(state, path, previous.pinned);
    }
    return;
  }
  if (previous !== null) {
    previous.dispose();
  }
  const binding = {
    path,
    key,
    isStyle,
    signal,
    dispose: null,
    native: false,
    pinned: undefined,
    base: nested !== null ? nested.base : null,
    original: nested !== null ? nested.original : undefined,
  };
  if (nested === null && useNative(instance, signal, key, isStyle, value)) {
    binding.native = true;
    binding.pinned = value;
    nativeBind(containerTagOf(instance.container), instance.nativeTag, key, signal.signalId);
    instance.nativeSignalBound = true;
  }
  const unsubscribe = subscribeBound(signal, nextValue => applyBound(instance, binding, nextValue));
  binding.dispose = unsubscribe;
  if (__DEV__) {
    let reason = null;
    if (signal.native === true && !binding.native) {
      reason = fallbackReason(instance, key, isStyle, value, nested !== null);
      Devtools.nativeFallback(signal, key, reason);
    }
    Devtools.bindingCreated(signal, instance, path, binding.native ? 'native' : 'js', reason);
    binding.dispose = () => {
      Devtools.bindingDisposed(signal, instance, path);
      unsubscribe();
    };
  }
  state.next.push(binding);
}

/** Binds a style value that is a signal or holds one (`transform: [{scale: sig}]`). */
function bindStyleValue(instance, state, basePath, styleKey, styleValue) {
  if (isSignal(styleValue)) {
    const value = plainValue(styleValue.peek());
    writeResolved(state, basePath, value);
    bindInstance(instance, state, basePath, styleKey, styleValue, value, null);
    return;
  }
  if (styleValue === null || typeof styleValue !== 'object') {
    return;
  }
  const found = collectNested(styleValue, basePath, 0, []);
  if (found.length === 0) {
    return;
  }
  writeResolved(state, basePath, resolveNested(styleValue));
  for (let i = 0; i < found.length; i++) {
    bindInstance(instance, state, found[i][0], styleKey, found[i][1], undefined, {base: basePath, original: styleValue});
  }
}

/**
 * Resolves the signal values in `props` and records the instance's bindings. Returns `props` itself
 * when nothing is bound, so the common path allocates nothing.
 */
function resolveProps(instance, props) {
  if (isSignalsUsed() !== true || props === null || typeof props !== 'object') {
    return props;
  }
  const state = {props, resolved: props, style: null, layers: null, next: null};
  for (const key in props) {
    if (key === 'children') {
      continue;
    }
    const value = props[key];
    if (key === 'style') {
      if (Array.isArray(value)) {
        // Idiomatic RN styles: an array of layers. Each layer can own a bound key of its own.
        for (let layer = 0; layer < value.length; layer++) {
          const styles = value[layer];
          if (styles === null || typeof styles !== 'object' || Array.isArray(styles)) {
            continue;
          }
          for (const styleKey in styles) {
            const styleValue = styles[styleKey];
            // Only an object can be or hold a signal: the path string is built for those alone.
            if (styleValue !== null && typeof styleValue === 'object') {
              bindStyleValue(instance, state, 'style[' + layer + '].' + styleKey, styleKey, styleValue);
            }
          }
        }
      } else if (value !== null && typeof value === 'object') {
        for (const styleKey in value) {
          const styleValue = value[styleKey];
          if (styleValue !== null && typeof styleValue === 'object') {
            bindStyleValue(instance, state, 'style.' + styleKey, styleKey, styleValue);
          }
        }
      }
    } else if (isSignal(value)) {
      const resolvedValue = plainValue(value.peek());
      writeResolved(state, key, resolvedValue);
      bindInstance(instance, state, key, key, value, resolvedValue, null);
    }
  }
  const previous = instance.bindings;
  if (previous != null && previous !== state.next) {
    for (let i = 0; i < previous.length; i++) {
      const old = previous[i];
      if (state.next === null || state.next.indexOf(old) === -1) {
        old.dispose();
      }
    }
  }
  if (previous != null || state.next !== null) {
    instance.bindings = state.next === null || state.next.length === 0 ? null : state.next;
  }
  return state.resolved;
}

// One write of a native signal reaches every binding of it with the same value: the encoded form of the last
// (value, key, type) is kept, so N bindings encode it once. A style key's encoding does not depend on the type.
let encodedFor = undefined;
let encodedKey = null;
let encodedType = null;
let encoded = undefined;

function encodedValue(instance, binding, value) {
  const type = binding.isStyle ? null : instance.type;
  if (value === encodedFor && binding.key === encodedKey && type === encodedType && value !== undefined) {
    return encoded;
  }
  const result = nativeValue(instance, binding.key, binding.isStyle, plainValue(value));
  if (typeof value !== 'object' && typeof value !== 'function') {
    // Only a primitive: an object's contents can change under the same identity.
    encodedFor = value;
    encodedKey = binding.key;
    encodedType = type;
    encoded = result;
  }
  return result;
}

/** Applies one changed bound value: a direct native write, or one buffer update and a commit. */
function applyBound(instance, binding, value) {
  if (binding.native === true) {
    const encoded = encodedValue(instance, binding, value);
    if (encoded !== undefined) {
      queueNativeSet(instance.container, binding.signal.signalId, encoded, instance, binding);
      return;
    }
    binding.native = false; // a value native cannot take: from here the tree owns the key
    if (__DEV__) {
      const reason = fallbackReason(instance, binding.key, binding.isStyle, plainValue(value), false);
      Devtools.nativeFallback(binding.signal, binding.key, reason);
      Devtools.bindingCreated(binding.signal, instance, binding.path, 'js', reason);
    }
  }
  writeBound(instance, binding, value);
}

/** One bound value into the instance's props and the commit buffer. */
function writeBound(instance, binding, value) {
  const oldProps = instance.currentProps;
  const next = {...oldProps};
  let written = value;
  let at;
  if (binding.base !== null) {
    // A signal nested in a style value: rebuild that one value from the element's own.
    written = resolveNested(binding.original);
    at = parseStylePath(binding.base);
  } else {
    at = parseStylePath(binding.path);
  }
  if (at === null) {
    next[binding.path] = written;
  } else if (at.layer < 0) {
    next.style = {...oldProps.style, [at.key]: written};
  } else {
    const style = oldProps.style.slice();
    style[at.layer] = {...style[at.layer], [at.key]: written};
    next.style = style;
  }
  instance.currentProps = next;
  if (instance.placed !== true) {
    return; // not created natively yet: `place` writes its props from `currentProps`
  }
  writeUpdate(instance, oldProps, next);
  scheduleBoundCommit(instance.container);
}

/** Drops every binding of `instance` (and its native bindings, once per node). */
function disposeBindings(instance) {
  const bindings = instance.bindings;
  instance.bindings = null;
  if (bindings == null) {
    return;
  }
  if (instance.nativeSignalBound === true) {
    instance.nativeSignalBound = false;
    if (nativeUnbind !== null) {
      const container = containerTagOf(instance.container);
      nativeUnbind(container, instance.nativeTag);
    }
  }
  for (let i = 0; i < bindings.length; i++) {
    bindings[i].dispose();
  }
}

/** A surface stopped: nothing queued for it may reach native, and nothing it held stays referenced. */
function clearContainer(containerTag) {
  for (const [key, entry] of pendingNativeSets) {
    if (entry.tag === containerTag) {
      pendingNativeSets.delete(key);
    }
  }
  lastSet = null;
  for (const container of pendingContainers) {
    if (containerTagOf(container) === containerTag) {
      pendingContainers.delete(container);
    }
  }
}

function writeBoundText(instance, binding, value) {
  const text = String(plainValue(value));
  instance.text = text;
  if (instance.placed !== true) {
    return; // not created natively yet: `place` writes the text from `text`
  }
  if (binding.native === true) {
    queueNativeSet(instance.container, binding.signal.signalId, text, instance, binding);
    return;
  }
  writeTextOp(instance, text);
}

function writeTextOp(instance, text) {
  writeOp(OP_TEXT, instance.nativeTag, sideIndex(text));
  scheduleBoundCommit(instance.container);
}

/**
 * A text child's binding, which is also its observer record in the signal: one object, no closures. It carries
 * what `foldNativeSets` and the devtools read of any binding (`path`, `key`, `signal`, `native`, `pinned`).
 */
class TextBinding {
  constructor(instance, signal, native, pinned) {
    this.signal = signal;
    this.native = native;
    this.pinned = pinned;
    this.instance = instance;
    this.state = 0; // the observer fields (LoomSignals `observeWith`)
    this.disposed = false;
    this.node = null;
  }

  fire(value) {
    writeBoundText(this.instance, this, value);
  }

  dispose() {
    if (__DEV__) {
      Devtools.bindingDisposed(this.signal, this.instance, 'text');
    }
    unobserve(this);
  }
}

// Constant for every text binding: on the prototype, not in each one.
Object.assign(TextBinding.prototype, {path: 'signal', key: 'text', isStyle: false, isEffect: true, isListener: true, listener: undefined});

/** A text child bound to `signal`: a native signal updates the raw text natively, others write an `OP_TEXT`. */
function bindText(instance, signal, text) {
  const native = signal.native === true && typeof signal.signalId === 'number' && nativeCapabilities() === true;
  const binding = new TextBinding(instance, signal, native, native ? text : undefined);
  observeWith(signal, binding); // `isSignal` is true only for Loom's own signals, which are all registered
  if (__DEV__) {
    Devtools.bindingCreated(signal, instance, 'text', binding.native ? 'native' : 'js', null);
  }
  return binding;
}

/**
 * The host of a signal child: the raw text node itself, carrying the binding. The value updates with one
 * `OP_TEXT` on its tag, or natively for a native signal. Its tag is final only when it is placed (a text
 * view's only child is folded into the view's CREATE with a reserved tag), so the native binding is made
 * there (`placedSignalText`).
 */
function createSignalText(props, container, hostContext, fiber) {
  if (__DEV__ && !hostContext.isInAParentText) {
    console.error('Text strings must be rendered within a <Text> component.');
  }
  const signal = props.signal;
  const text = String(plainValue(signal != null && isSignal(signal) ? signal.peek() : signal));
  const instance = new TextInstance(allocateTags(1), text, fiber, container);
  adoptSignalText(instance, signal, text);
  return instance;
}

function adoptSignalText(instance, signal, text) {
  instance.hostType = 'LoomSignalText';
  instance.signalText = true;
  if (isSignal(signal)) {
    instance.bindings = [bindText(instance, signal, text)];
  }
}

/** The text node has its final tag and is in the commit: a native signal can now address it. */
function placedSignalText(instance) {
  const bindings = instance.bindings;
  if (bindings != null && bindings[0].native === true && instance.nativeSignalBound !== true) {
    instance.nativeSignalBound = true;
    nativeBind(containerTagOf(instance.container), instance.nativeTag, 'text', bindings[0].signal.signalId);
  }
}

/** A replayed raw text node adopted by a signal text element (snapshot hydration). */
function hydrateSignalText(node, props, handle) {
  const signal = props.signal;
  const text = String(plainValue(signal != null && isSignal(signal) ? signal.peek() : signal));
  node.internalInstanceHandle = handle;
  node.hydrated = true;
  adoptSignalText(node, signal, text);
  if (node.text !== text) {
    node.text = text;
    writeTextOp(node, text);
  }
  placedSignalText(node);
  return true;
}

/**
 * The raw text node of a folded block that shows a signal (LoomBlock.js): the same instance a `LoomSignalText`
 * element makes, with the tag the block gave it. The block owns the binding and disposes it with the block.
 */
function createBlockText(tag, signal, container) {
  const text = String(plainValue(isSignal(signal) ? signal.peek() : signal));
  const instance = new TextInstance(tag, text, null, container);
  adoptSignalText(instance, signal, text);
  return instance;
}

/** A `LoomSignalText` element received a different `signal` prop. */
function updateSignalText(instance, oldProps, newProps) {
  repointSignalText(instance, newProps.signal);
}

/** A signal text now shows `signal`: its binding moves there, and the text is written once. */
function repointSignalText(instance, signal) {
  const binding = instance.bindings != null ? instance.bindings[0] : null;
  if (binding != null && binding.signal === signal) {
    return;
  }
  if (binding != null) {
    disposeBindings(instance);
  }
  if (isSignal(signal)) {
    const next = bindText(instance, signal, String(plainValue(signal.peek())));
    instance.bindings = [next];
    placedSignalText(instance);
    // The new signal's value goes through the same route a later change takes.
    writeBoundText(instance, next, signal.peek());
  }
}

module.exports = {
  resolveProps,
  applyBound,
  disposeBindings,
  createSignalText,
  createBlockText,
  repointSignalText,
  placedSignalText,
  hydrateSignalText,
  updateSignalText,
  scheduleBoundCommit,
  clearContainer,
  foldNativeSets,
};
