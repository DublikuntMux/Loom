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
 * With `signal(v, {native: true})` and a paint-only key, the value skips the commit entirely:
 * `loomSignalSet` hands it to the native signal table (`LoomSignalTable`), and the tree keeps the
 * value it was created with.
 *
 * `LoomSignalText` is the host element a signal child becomes. It is a normal text view with one
 * raw-text child (the reserved `tag + 2`), so a value change is one `OP_TEXT` op.
 */
'use strict';

const {OP_TEXT, sideIndex, writeUpdate, writeOp, hasOps, commit} = require('./LoomBuffer');
const {allocateTags, getType, Instance, TextInstance} = require('./LoomTypes');
const {processColor} = require('./LoomRNContract');
const {isSignal, isSignalsUsed} = require('./LoomSignals');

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

// The native signal table, when this build has one (phase 4). Read once, after the binding exists.
let nativeRead = false;
let nativeSet = null;
let nativeBind = null;
let nativeUnbind = null;
let nativePaintKeys = null;

function nativeCapabilities() {
  if (!nativeRead) {
    const ui = global.nativeFabricUIManager;
    if (ui == null) {
      return null; // asked before the binding installed: ask again next time
    }
    nativeRead = true;
    if (typeof ui.loomSignalSet === 'function') {
      nativeSet = ui.loomSignalSet;
      nativeBind = ui.loomSignalBind;
      nativeUnbind = ui.loomSignalUnbind;
      const keys = ui.loomSignalKeys;
      nativePaintKeys = new Set(Array.isArray(keys) ? keys : []);
    }
  }
  return nativePaintKeys;
}

/**
 * The value the native table takes for `key`, or undefined when it cannot take this one. It is the
 * form the commit buffer writes: a colour is the processed integer (never the string `'red'`), an
 * opacity a number.
 */
function nativeValue(key, value) {
  if (key === 'backgroundColor') {
    if (typeof value === 'number') {
      return value;
    }
    const color = typeof value === 'string' ? processColor(value) : null;
    return typeof color === 'number' ? color : undefined;
  }
  return typeof value === 'number' ? value : undefined;
}

// Native sets are coalesced per (container, signal) and sent once per microtask: N bindings of one signal
// each get the new value from their own subscription, but the native table fans one value out to all of
// them, so one `loomSignalSet` is all it takes (200 bindings used to mean 200 worker jobs per write).
const pendingNativeSets = new Map();
let nativeSetScheduled = false;

function queueNativeSet(container, signalId, value) {
  pendingNativeSets.set(containerTagOf(container) + ':' + signalId, {tag: containerTagOf(container), signalId, value});
  if (nativeSetScheduled === true) {
    return;
  }
  nativeSetScheduled = true;
  scheduleMicrotask(flushNativeSets);
}

function flushNativeSets() {
  nativeSetScheduled = false;
  const sets = Array.from(pendingNativeSets.values());
  pendingNativeSets.clear();
  if (nativeSet === null) {
    return;
  }
  for (let i = 0; i < sets.length; i++) {
    nativeSet(sets[i].tag, sets[i].signalId, sets[i].value);
  }
}

/** True when this path can skip the commit: an opt-in signal, a paint-only key, a value native takes. */
function useNative(signal, key, value) {
  if (signal.native !== true || typeof signal.signalId !== 'number') {
    return false;
  }
  const keys = nativeCapabilities();
  if (keys === null || keys.has(key) !== true) {
    return false;
  }
  return nativeValue(key, value) !== undefined;
}

// Bound commits are collected per container and flushed once per microtask.
const pendingContainers = new Set();
let commitScheduled = false;

function scheduleBoundCommit(container) {
  if (container == null) {
    return;
  }
  pendingContainers.add(container);
  if (commitScheduled === true) {
    return;
  }
  commitScheduled = true;
  scheduleMicrotask(flushBoundCommits);
}

function flushBoundCommits() {
  commitScheduled = false;
  const containers = Array.from(pendingContainers);
  pendingContainers.clear();
  for (let i = 0; i < containers.length; i++) {
    if (!hasOps()) {
      // React's own commit already flushed the shared buffer.
      return;
    }
    commit(containerTagOf(containers[i]));
  }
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
    state.layers = new Map();
  }
  state.resolved.style = state.style;
  let layer = state.layers.get(at.layer);
  if (layer === undefined) {
    layer = {...state.style[at.layer]};
    state.style[at.layer] = layer;
    state.layers.set(at.layer, layer);
  }
  layer[at.key] = value;
}

function bindInstance(instance, state, path, key, signal, value) {
  if (state.next === null) {
    state.next = [];
  }
  const previous = findBinding(instance.bindings, path);
  if (previous !== null && previous.signal === signal) {
    state.next.push(previous);
    if (previous.native === true) {
      // Native owns the key: the tree keeps the value it was created with.
      writeResolved(state, path, previous.pinned);
    }
    return;
  }
  if (previous !== null) {
    previous.dispose();
  }
  const binding = {path, key, signal, dispose: null, native: false, pinned: undefined};
  if (useNative(signal, key, value)) {
    binding.native = true;
    binding.pinned = value;
    if (nativeBind !== null) {
      nativeBind(containerTagOf(instance.container), instance.nativeTag, key, signal.signalId);
      instance.nativeSignalBound = true;
    }
  }
  binding.dispose = signal.subscribe(nextValue => applyBound(instance, binding, nextValue));
  state.next.push(binding);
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
            if (isSignal(styleValue)) {
              const path = 'style[' + layer + '].' + styleKey;
              const value = plainValue(styleValue.peek());
              writeResolved(state, path, value);
              bindInstance(instance, state, path, styleKey, styleValue, value);
            }
          }
        }
      } else if (value !== null && typeof value === 'object') {
        for (const styleKey in value) {
          const styleValue = value[styleKey];
          if (isSignal(styleValue)) {
            const path = 'style.' + styleKey;
            const resolvedValue = plainValue(styleValue.peek());
            writeResolved(state, path, resolvedValue);
            bindInstance(instance, state, path, styleKey, styleValue, resolvedValue);
          }
        }
      }
    } else if (isSignal(value)) {
      const resolvedValue = plainValue(value.peek());
      writeResolved(state, key, resolvedValue);
      bindInstance(instance, state, key, key, value, resolvedValue);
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

/** Applies one changed bound value: a direct native write, or one buffer update and a commit. */
function applyBound(instance, binding, value) {
  if (binding.native === true) {
    const encoded = nativeValue(binding.key, value);
    if (encoded !== undefined && nativeSet !== null) {
      queueNativeSet(instance.container, binding.signal.signalId, encoded);
      return;
    }
    binding.native = false; // a value native cannot take: from here the tree owns the key
  }
  const oldProps = instance.currentProps;
  const next = {...oldProps};
  const at = parseStylePath(binding.path);
  if (at === null) {
    next[binding.path] = value;
  } else if (at.layer < 0) {
    next.style = {...oldProps.style, [at.key]: value};
  } else {
    const style = oldProps.style.slice();
    style[at.layer] = {...style[at.layer], [at.key]: value};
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
      nativeUnbind(containerTagOf(instance.container), instance.nativeTag);
    }
  }
  for (let i = 0; i < bindings.length; i++) {
    bindings[i].dispose();
  }
}

function writeBoundText(instance, value) {
  if (instance.placed !== true) {
    // Not created natively yet: `place` folds the raw-text child into the CREATE.
    const children = instance.children;
    if (children != null && children.length === 1) {
      children[0].text = String(plainValue(value));
    }
    return;
  }
  writeOp(OP_TEXT, instance.nativeTag + 2, sideIndex(String(plainValue(value))));
  scheduleBoundCommit(instance.container);
}

/**
 * The host of a signal child: a text view whose single raw-text child is the signal's value. The
 * value updates with one `OP_TEXT` on the reserved child tag, exactly like a block's text slot.
 */
function createSignalText(props, container, hostContext, fiber) {
  const signal = props.signal;
  const text = String(plainValue(signal != null && isSignal(signal) ? signal.peek() : signal));
  const hostProps = {};
  for (const key in props) {
    if (key !== 'signal') {
      hostProps[key] = props[key];
    }
  }
  const type = hostContext.isInAParentText === true ? 'RCTVirtualText' : 'RCTText';
  const instance = new Instance(allocateTags(2), getType(type), hostProps, fiber, container);
  instance.hostType = 'LoomSignalText';
  instance.signalText = true;
  instance.children = [new TextInstance(instance.nativeTag + 2, text, fiber, container)];
  if (isSignal(signal)) {
    const binding = {path: 'signal', signal, dispose: null, native: false, pinned: undefined};
    binding.dispose = signal.subscribe(value => writeBoundText(instance, value));
    instance.bindings = [binding];
  }
  return instance;
}

/** A `LoomSignalText` element received a different `signal` prop. */
function updateSignalText(instance, oldProps, newProps) {
  instance.currentProps = newProps;
  const signal = newProps.signal;
  const binding = instance.bindings != null ? instance.bindings[0] : null;
  if (binding != null && binding.signal === signal) {
    return;
  }
  if (binding != null) {
    binding.dispose();
    instance.bindings = null;
  }
  if (isSignal(signal)) {
    const next = {path: 'signal', signal, dispose: null, native: false, pinned: undefined};
    next.dispose = signal.subscribe(value => writeBoundText(instance, value));
    instance.bindings = [next];
    writeBoundText(instance, signal.peek());
  }
}

module.exports = {
  resolveProps,
  applyBound,
  disposeBindings,
  createSignalText,
  updateSignalText,
  scheduleBoundCommit,
};
