/**
 * Loom signals: the reactive core behind `useLoomState`, the host bindings (LoomBind.js) and
 * `loomComponent`. No React import: hooks live in LoomHooks.js, and this module only knows
 * plain nodes.
 *
 * Push-dirty, pull-value. A write marks every observer DIRTY (computed values propagate the
 * mark to their own observers) and queues effects; the queue is drained once, at the outermost
 * `batch` exit, in insertion order. A computed value recomputes itself the first time it is read
 * while dirty, so an effect that reads a diamond of computeds sees every branch's new value and
 * runs once.
 *
 *   const a = signal(1);
 *   const b = computed(() => a.value * 2);
 *   effect(() => console.log(b.value)); // 2, then re-runs on every write to `a`
 *   a.value = 3;                        // logs 6
 */
'use strict';

const IS_SIGNAL = Symbol.for('react-native-loom.signal');

const CLEAN = 0;
const DIRTY = 1;

// A write inside an effect queues the effect again. A well-formed graph settles in a few passes;
// more passes than this is a cycle, and looping forever would freeze the app. This counts passes,
// not effects: one pass may run any number of independent effects (200 bound views are not a loop).
const MAX_EFFECT_PASSES = 100;

let activeObserver = null;
let batchDepth = 0;
let flushing = false;
let pendingEffects = new Set();
let signalsUsed = false;
let nextSignalId = 0;

/** True once any `signal()` was created; the renderer's binding hooks are inert before that. */
function isSignalsUsed() {
  return signalsUsed;
}

/** The signal's node, so helper modules can attach a read hook without a second registry. */
const nodes = new WeakMap();

function link(observer, source) {
  if (source.observers.has(observer)) {
    return; // the same signal read again in one run: already linked
  }
  observer.sources.push({node: source, version: source.version});
  source.observers.add(observer);
}

function unlink(observer) {
  const sources = observer.sources;
  for (let i = 0; i < sources.length; i++) {
    sources[i].node.observers.delete(observer);
  }
  sources.length = 0;
}

/**
 * Marks `node` dirty and, for a computed value, its observers too (the notification is eager and
 * value-agnostic: an effect whose computed input did not actually change may run again, which is
 * the safe direction). A node already dirty needs no second visit: whatever marked it first
 * propagated the same information.
 */
function markDirty(node) {
  if (node.state === DIRTY) {
    return;
  }
  node.state = DIRTY;
  if (node.isEffect === true) {
    pendingEffects.add(node);
    return;
  }
  const observers = node.observers;
  for (const observer of observers) {
    markDirty(observer);
  }
}

/** Runs the queued effects. Writes made by an effect join the next pass of this same loop. */
function flush() {
  if (flushing) {
    return; // an effect wrote: the outer loop takes it
  }
  flushing = true;
  // One effect throwing must not strand the others of its pass: a node left DIRTY outside the queue
  // would never run again (`markDirty` skips a node that is already DIRTY). Run them all, then
  // rethrow the first error.
  let failed = false;
  let firstError;
  try {
    let passes = 0;
    while (pendingEffects.size !== 0) {
      if (++passes > MAX_EFFECT_PASSES) {
        pendingEffects.clear();
        throw new Error(
          'Loom signals: effect loop (more than ' + MAX_EFFECT_PASSES + ' passes); a signal write keeps triggering effects',
        );
      }
      const ready = pendingEffects;
      pendingEffects = new Set();
      for (const node of ready) {
        if (node.disposed === true) {
          continue;
        }
        try {
          runEffect(node);
        } catch (error) {
          if (!failed) {
            failed = true;
            firstError = error;
          }
        }
      }
    }
  } finally {
    flushing = false;
  }
  if (failed) {
    throw firstError;
  }
}

function runEffect(node) {
  node.state = CLEAN;
  unlink(node);
  if (node.cleanup !== null) {
    const cleanup = node.cleanup;
    node.cleanup = null;
    cleanup();
  }
  const previousObserver = activeObserver;
  activeObserver = node;
  let result;
  try {
    result = node.fn();
  } finally {
    activeObserver = previousObserver;
  }
  node.cleanup = typeof result === 'function' ? result : null;
}

/** A writable source. `peek()` and the getters read it without tracking; nothing schedules a render. */
function signal(initial, options) {
  signalsUsed = true;
  const node = {
    value: initial,
    version: 0,
    observers: new Set(),
    state: CLEAN,
  };
  const source = {
    get value() {
      if (activeObserver !== null) {
        link(activeObserver, node);
      }
      return node.value;
    },
    set value(next) {
      if (Object.is(node.value, next)) {
        return; // an equal write changes nothing: no version bump, no effect
      }
      node.value = next;
      node.version++;
      if (node.observers.size !== 0) {
        for (const observer of node.observers) {
          markDirty(observer);
        }
      }
      if (batchDepth === 0) {
        flush();
      }
    },
    peek() {
      return node.value;
    },
    subscribe(listener) {
      return subscribeTo(node, readSource, listener);
    },
    valueOf() {
      return node.value;
    },
    toString() {
      return String(node.value);
    },
    [IS_SIGNAL]: true,
  };
  if (options != null && options.native === true) {
    // The native signal table (phase 4) addresses a signal by this id.
    source.native = true;
    source.signalId = ++nextSignalId;
  }
  nodes.set(source, node);
  return source;
}

function readSource(node) {
  if (activeObserver !== null) {
    link(activeObserver, node);
  }
  return node.value;
}

/**
 * A read-only view over the same node. `useLoomState` returns one, so a component cannot write
 * through `.value` and bypass its setter. Bindings treat it exactly like the signal: same node,
 * same `subscribe`, same marker.
 */
function readonly(source) {
  const node = nodes.get(source);
  if (node === undefined) {
    return source; // not a Loom signal: nothing to wrap
  }
  const view = {
    peek() {
      return node.value;
    },
    subscribe(listener) {
      return subscribeTo(node, readSource, listener);
    },
    valueOf() {
      return node.value;
    },
    toString() {
      return String(node.value);
    },
    [IS_SIGNAL]: true,
  };
  Object.defineProperty(view, 'value', {
    enumerable: true,
    get() {
      return readSource(node);
    },
    set(_value) {
      if (__DEV__) {
        throw new Error('Loom: write through the setter returned by useLoomState');
      }
    },
  });
  if (source.native === true) {
    view.native = true;
    view.signalId = source.signalId;
  }
  nodes.set(view, node);
  return view;
}

function recompute(node) {
  if (node.computing === true) {
    throw new Error('Loom signals: a computed value reads itself');
  }
  unlink(node);
  node.computing = true;
  node.error = null;
  node.state = CLEAN;
  const previousObserver = activeObserver;
  activeObserver = node;
  let next;
  try {
    next = node.fn();
  } catch (error) {
    node.computing = false;
    node.error = error;
    activeObserver = previousObserver;
    return;
  }
  activeObserver = previousObserver;
  node.computing = false;
  if (!Object.is(node.value, next)) {
    node.value = next;
    node.version++;
  }
}

function peekComputed(node) {
  if (node.state === DIRTY) {
    recompute(node);
  }
  if (node.error !== null) {
    // Rethrown on every read until a dependency changes and the recompute succeeds.
    throw node.error;
  }
  return node.value;
}

function readComputed(node) {
  const value = peekComputed(node);
  if (activeObserver !== null) {
    link(activeObserver, node);
  }
  return value;
}

/** A read-only, cached, lazy value derived from other signals. */
function computed(fn) {
  const node = {
    fn,
    value: undefined,
    error: null,
    version: 0,
    observers: new Set(),
    sources: [],
    state: DIRTY,
    isEffect: false,
    computing: false,
  };
  const source = {
    get value() {
      return readComputed(node);
    },
    peek() {
      return peekComputed(node);
    },
    subscribe(listener) {
      return subscribeTo(node, readComputed, listener);
    },
    valueOf() {
      return peekComputed(node);
    },
    toString() {
      return String(peekComputed(node));
    },
    [IS_SIGNAL]: true,
  };
  nodes.set(source, node);
  return source;
}

/** `fn` runs now and again whenever a signal it read changes; it may return a cleanup. */
function effect(fn) {
  const node = {
    fn,
    cleanup: null,
    sources: [],
    state: DIRTY,
    isEffect: true,
    disposed: false,
  };
  pendingEffects.add(node);
  if (batchDepth === 0) {
    flush();
  }
  return function dispose() {
    if (node.disposed === true) {
      return;
    }
    node.disposed = true;
    pendingEffects.delete(node);
    unlink(node);
    if (node.cleanup !== null) {
      const cleanup = node.cleanup;
      node.cleanup = null;
      cleanup();
    }
  };
}

/**
 * An effect that reads `read(node)` and calls `listener(value)` on every change after the first
 * read (which only registers the subscription). It is what a signal's `subscribe` is made of.
 */
function subscribeTo(node, read, listener) {
  let primed = false;
  return effect(() => {
    const value = read(node);
    if (primed === true) {
      // The listener is not a dependency of the subscription: what it reads must not re-run it.
      untracked(() => listener(value));
    }
    primed = true;
  });
}

/** Writes inside `fn` notify once, at the outermost exit. */
function batch(fn) {
  batchDepth++;
  try {
    return fn();
  } finally {
    if (--batchDepth === 0) {
      flush();
    }
  }
}

/** Runs `fn` without recording the signals it reads as dependencies of the active observer. */
function untracked(fn) {
  const previousObserver = activeObserver;
  activeObserver = null;
  try {
    return fn();
  } finally {
    activeObserver = previousObserver;
  }
}

function isSignal(value) {
  return value != null && value[IS_SIGNAL] === true;
}

module.exports = {
  IS_SIGNAL,
  signal,
  computed,
  effect,
  batch,
  untracked,
  isSignal,
  isSignalsUsed,
  readonly,
};
