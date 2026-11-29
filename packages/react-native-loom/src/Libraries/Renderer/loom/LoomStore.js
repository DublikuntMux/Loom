/**
 * Loom stores: a plain object or array whose every field is reactive, for state with structure.
 *
 *   export const app = createStore({user: {name: 'Ann'}, todos: []});
 *   <Text>{app.user.name}</Text>            // bound to that one field (react-native-loom/babel)
 *   app.user.name = 'Bo';                   // updates only what read `user.name`
 *   app.todos.push({title: 'x', done: false});
 *
 * A store is a proxy over the object it was given (it takes ownership: change it through the store). A field read
 * while something tracks (a computed value, an effect, a binding, a compiled render) subscribes to that field alone;
 * the field's signal is made on its first tracked read, so an untracked read (a handler) is one trap and one property
 * read. Nested plain objects and arrays are stores too. An array tracks each index and its `length`, and its
 * mutating methods (`push`, `splice`, `sort`, ...) notify once. Adding or deleting a key notifies whatever enumerated
 * the object (`Object.keys`, `for...in`, `in`).
 *
 * Only plain objects (prototype `Object.prototype` or null) and arrays are wrapped: a `Date`, a `Map` or a class
 * instance is a value, replaced as a whole.
 *
 * `snapshot(part)` is a store part as an immutable copy for code that compares by identity (a FlatList's `data`, a
 * memo'd row). A part's copy changes identity whenever anything inside it changes, and unchanged parts keep theirs
 * (structural sharing). Read while tracking, it subscribes to the whole part. The compiler passes a store part to a
 * library component this way. Versions (what a snapshot compares) are kept only once a snapshot was taken, so a
 * store that never meets a library list pays nothing for them.
 *
 * Each store object has one handler (its `Meta`): a trap reads the field signals through `this`, with no lookup.
 */
'use strict';

const {signal, batch, startBatch, endBatch, isTracking, checkUntrackedRead} = require('./LoomSignals');

const RAW = Symbol.for('react-native-loom.store.raw');
const MUTATORS = new Set(['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin']);
const hasOwn = Object.prototype.hasOwnProperty;
const Devtools = __DEV__ ? require('./LoomDevtools') : null;

const metas = new WeakMap(); // raw -> its Meta (the proxy handler)
let versioning = false; // set by the first snapshot: from then on writes keep versions and parents
let changeEpoch = 0; // one per `changed` walk: a Meta already bumped in this walk is skipped

function wrappable(value) {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  if (Array.isArray(value)) {
    return true;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function rawOf(value) {
  return value !== null && typeof value === 'object' && value[RAW] !== undefined ? value[RAW] : value;
}

const handler = {
  get(raw, key, receiver) {
    if (typeof key === 'symbol') {
      return key === RAW ? raw : Reflect.get(raw, key, receiver);
    }
    const value = raw[key];
    const type = typeof value;
    if (type === 'function') {
      return this.array && MUTATORS.has(key) && !hasOwn.call(raw, key) ? mutator(key) : value;
    }
    if (isTracking()) {
      fieldOf(this, key).value; // eslint-disable-line no-unused-expressions
    } else if (__DEV__) {
      checkUntrackedRead(this.path + '.' + key);
    }
    if (type === 'object' && value !== null && wrappable(value)) {
      return childProxy(this, key, value);
    }
    return value;
  },
  set(raw, key, value) {
    const next = rawOf(value);
    if (typeof key === 'symbol') {
      raw[key] = next;
      return true;
    }
    const had = hasOwn.call(raw, key);
    if (had && Object.is(raw[key], next)) {
      return true;
    }
    if (this.array && key === 'length') {
      const oldLength = raw.length;
      raw.length = next;
      batch(() => {
        for (let i = next; i < oldLength; i++) {
          touch(this, String(i), undefined);
        }
        touch(this, 'length', raw.length);
        touchKeys(this);
        if (versioning) {
          changed(this);
        }
      });
      return true;
    }
    const oldLength = this.array ? raw.length : 0;
    raw[key] = next;
    if (versioning && wrappable(next)) {
      addParent(metaOf(next), this);
    }
    if (had && !versioning) {
      touch(this, key, next); // the common write: one field, one notification, no batch
      return true;
    }
    startBatch();
    try {
      touch(this, key, next);
      if (!had) {
        touchKeys(this);
      }
      if (this.array && raw.length !== oldLength) {
        touch(this, 'length', raw.length);
      }
      if (versioning) {
        changed(this);
      }
    } finally {
      endBatch();
    }
    return true;
  },
  deleteProperty(raw, key) {
    if (!hasOwn.call(raw, key)) {
      return true;
    }
    delete raw[key];
    batch(() => {
      touch(this, key, undefined);
      touchKeys(this);
      if (versioning) {
        changed(this);
      }
    });
    return true;
  },
  has(raw, key) {
    if (typeof key !== 'symbol' && isTracking()) {
      keysOf(this).value; // eslint-disable-line no-unused-expressions
    }
    return key in raw;
  },
  ownKeys(raw) {
    if (isTracking()) {
      keysOf(this).value; // eslint-disable-line no-unused-expressions
    }
    return Reflect.ownKeys(raw);
  },
};

/** The proxy handler of one store object, and everything reactive about it. */
function Meta(raw, path) {
  this.raw = raw;
  this.array = Array.isArray(raw);
  this.proxy = null;
  this.fields = null; // key -> signal (a null-prototype object), made on the first tracked read of the field
  this.keys = null; // the signal of its key set (enumeration)
  this.versionSignal = null;
  this.version = 0;
  this.parents = null; // the Metas that hold it (versioning only)
  this.snapshot = null;
  this.snapshotVersion = -1;
  this.changedEpoch = 0;
  this.path = path;
}
Meta.prototype = handler;

function metaOf(raw, path) {
  let meta = metas.get(raw);
  if (meta === undefined) {
    meta = new Meta(raw, path !== undefined ? path : 'store');
    metas.set(raw, meta);
  }
  return meta;
}

function proxyOf(meta) {
  if (meta.proxy === null) {
    meta.proxy = new Proxy(meta.raw, meta);
  }
  return meta.proxy;
}

function childProxy(parent, key, value) {
  const meta = metaOf(value, __DEV__ ? parent.path + (parent.array ? '[' + key + ']' : '.' + key) : undefined);
  if (versioning) {
    addParent(meta, parent);
  }
  return proxyOf(meta);
}

function fieldOf(meta, key) {
  let fields = meta.fields;
  if (fields === null) {
    fields = meta.fields = Object.create(null);
  }
  let sig = fields[key];
  if (sig === undefined) {
    sig = signal(meta.raw[key], __DEV__ ? {name: meta.path + '.' + key, kind: 'store'} : undefined);
    fields[key] = sig;
  }
  return sig;
}

function keysOf(meta) {
  if (meta.keys === null) {
    meta.keys = signal(0, __DEV__ ? {name: meta.path + ' (keys)', kind: 'store'} : undefined);
  }
  return meta.keys;
}

/** Writes the field's signal, if anything ever tracked it. */
function touch(meta, key, value) {
  if (meta.fields !== null) {
    const sig = meta.fields[key];
    if (sig !== undefined) {
      sig.value = value;
    }
  }
}

function touchKeys(meta) {
  if (meta.keys !== null) {
    meta.keys.value = meta.keys.peek() + 1;
  }
}

function addParent(child, parent) {
  if (child.parents === null) {
    child.parents = new Set();
  }
  child.parents.add(parent);
}

/** A write reached `meta`: it and every part that holds it have a new version (and a new snapshot). */
function changed(meta) {
  const epoch = ++changeEpoch;
  let stack = null; // only a part held in two places branches the walk
  let current = meta;
  while (current !== null) {
    let next = null;
    if (current.changedEpoch !== epoch) {
      current.changedEpoch = epoch; // a part held twice, or a cycle, is bumped once
      current.version++;
      if (current.versionSignal !== null) {
        current.versionSignal.value = current.version;
      }
      const parents = current.parents;
      if (parents !== null) {
        for (const parent of parents) {
          if (next === null) {
            next = parent;
          } else {
            (stack || (stack = [])).push(parent);
          }
        }
      }
    }
    current = next !== null ? next : stack !== null && stack.length > 0 ? stack.pop() : null;
  }
}

const mutatorCache = new Map();
function mutator(name) {
  let fn = mutatorCache.get(name);
  if (fn === undefined) {
    const method = Array.prototype[name];
    fn = function storeMutator(...args) {
      return batch(() => method.apply(this, args));
    };
    mutatorCache.set(name, fn);
  }
  return fn;
}

function copyOf(meta) {
  if (meta.snapshotVersion === meta.version && meta.snapshot !== null) {
    return meta.snapshot;
  }
  const raw = meta.raw;
  let copy;
  if (meta.array) {
    copy = new Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      copy[i] = copyValue(meta, i, raw[i]);
    }
  } else {
    copy = Object.getPrototypeOf(raw) === null ? Object.create(null) : {};
    for (const key in raw) {
      copy[key] = copyValue(meta, key, raw[key]);
    }
  }
  if (__DEV__) {
    Object.freeze(copy); // a snapshot is read-only: write through the store
  }
  meta.snapshot = copy;
  meta.snapshotVersion = meta.version;
  return copy;
}

function copyValue(parent, key, value) {
  if (!wrappable(value)) {
    return value;
  }
  const child = metaOf(value, __DEV__ ? parent.path + (parent.array ? '[' + key + ']' : '.' + key) : undefined);
  addParent(child, parent);
  return copyOf(child);
}

/** A store part as an immutable copy (any other value as it is); subscribes to the whole part while tracking. */
function snapshot(value) {
  if (!isStore(value)) {
    return value;
  }
  versioning = true;
  const meta = metaOf(value[RAW]);
  if (isTracking()) {
    if (meta.versionSignal === null) {
      meta.versionSignal = signal(meta.version, __DEV__ ? {name: meta.path + ' (any change)', kind: 'store'} : undefined);
    }
    meta.versionSignal.value; // eslint-disable-line no-unused-expressions
  }
  return copyOf(meta);
}

/** A store over `initial` (a plain object or an array). `options.name` names it in devtools (the compiler adds it). */
function createStore(initial, options) {
  const raw = rawOf(initial);
  if (!wrappable(raw)) {
    throw new TypeError('Loom: createStore takes a plain object or an array, got ' + (raw === null ? 'null' : typeof raw));
  }
  const name = options != null && options.name != null ? options.name : 'store';
  if (__DEV__) {
    Devtools.storeCreated(name, options != null ? options.source : undefined, raw);
  }
  return proxyOf(metaOf(raw, name));
}

/** True for a store (or a nested object of one). */
function isStore(value) {
  return value !== null && typeof value === 'object' && value[RAW] !== undefined;
}

module.exports = {createStore, isStore, snapshot};
