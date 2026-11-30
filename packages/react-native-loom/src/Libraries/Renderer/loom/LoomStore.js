/**
 * Loom stores: a plain object whose every field is reactive, for state with structure.
 *
 *   export const app = createStore({user: {name: 'Ann'}, todos: []});
 *   <Text>{app.user.name}</Text>            // bound to that one field (react-native-loom/babel)
 *   app.user.name = 'Bo';                   // updates only what read `user.name`
 *   app.todos.push({title: 'x', done: false});
 *   setKey(app.user, 'avatar', url);        // a new key: added explicitly
 *   deleteKey(app.user, 'avatar');
 *
 * A store is the object it was given, turned reactive in place: each field becomes a getter and a setter (own and
 * enumerable, so `Object.keys`, spread and `JSON.stringify` see plain fields). A field read while something tracks (a
 * computed value, an effect, a binding, a compiled render) subscribes to that field alone; its signal is made on the
 * first tracked read, so an untracked read is one getter call. Nested plain objects and arrays become reactive too.
 *
 * What a getter cannot see is a change of shape: a key added by assignment, a `delete`, an array element written by
 * index or a `length` write. Those go through `setKey` and `deleteKey` (and an array's own methods, which are wrapped).
 * In development builds the store is wrapped in a proxy that forwards everything to the same object and warns about
 * those writes, so development and release behave the same and only development checks the use.
 *
 * An array is tracked as a whole: reading it through its field subscribes to any change of its contents (its methods,
 * `setKey`, `deleteKey`), and the objects in it are fine-grained like any other. Adding or deleting a key of an object
 * notifies whatever read that object through its field.
 *
 * `snapshot(part)` is a store part as an immutable copy for code that compares by identity (a FlatList's `data`, a
 * memo'd row). A part's copy changes identity whenever anything inside it changes, and unchanged parts keep theirs.
 * Versions (what a snapshot compares) are kept only for the parts a snapshot copied, and what holds them, so the rest of
 * a store keeps the plain write path.
 */
'use strict';

const {signal, startBatch, endBatch, isTracking, checkUntrackedRead, notify} = require('./LoomSignals');

const META = Symbol.for('react-native-loom.store.meta');
const RAW = Symbol.for('react-native-loom.store.raw');
const MUTATORS = ['push', 'pop', 'shift', 'unshift', 'splice', 'sort', 'reverse', 'fill', 'copyWithin'];
const hasOwn = Object.prototype.hasOwnProperty;
const Devtools = __DEV__ ? require('./LoomDevtools') : null;

let changeEpoch = 0;

function plainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function wrappable(value) {
  return Array.isArray(value) || plainObject(value);
}

/** The store object behind a development proxy (anything else as it is). */
function rawOf(value) {
  if (__DEV__ && value !== null && typeof value === 'object') {
    const raw = value[RAW];
    if (raw !== undefined) {
      return raw;
    }
  }
  return value;
}

function metaOf(value) {
  return value !== null && typeof value === 'object' && hasOwn.call(value, META) ? value[META] : undefined;
}

/** What code receives for a store value: the development proxy of a store object, else the value itself. */
function exposed(value) {
  if (__DEV__) {
    const meta = metaOf(value);
    if (meta !== undefined) {
      return devProxyOf(meta);
    }
  }
  return value;
}

/** Everything reactive about one store object or array. */
function Meta(target, path) {
  this.target = target;
  this.array = Array.isArray(target);
  this.proxy = null;
  this.holders = null; // the field states and arrays that hold it: a change of its shape notifies them
  this.fields = this.array ? null : Object.create(null); // key -> {value, signal}: what each getter reads
  this.version = 0;
  this.versionSignal = null;
  this.parents = null; // the Metas that hold it (versioned parts only)
  this.versioned = false; // a snapshot copied it: writes bump its version and its holders'
  this.snapshot = null;
  this.snapshotVersion = -1;
  this.changedEpoch = 0;
  this.path = path;
}

/**
 * Its keys (an object) or contents (an array) changed: whatever read it through a field hears of it through that
 * field's signal (one link per level), and an array that holds it passes the change on.
 */
function touchShape(meta) {
  const holders = meta.holders;
  if (holders === null) {
    return;
  }
  for (const holder of holders) {
    if (holder instanceof Meta) {
      touchShape(holder);
    } else if (holder.signal !== null) {
      notify(holder.signal);
    }
  }
}

function addHolder(meta, holder) {
  if (meta.holders === null) {
    meta.holders = new Set();
  }
  meta.holders.add(holder);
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
  let stack = null;
  let current = meta;
  while (current !== null) {
    let next = null;
    if (current.changedEpoch !== epoch) {
      current.changedEpoch = epoch;
      current.version++;
      if (current.versionSignal !== null) {
        current.versionSignal.value = current.version;
      }
      if (current.parents !== null) {
        for (const parent of current.parents) {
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

/**
 * `value` as the store keeps it: a plain object or array becomes reactive (in place), held by `parent` (through the
 * field `holder`, or as an array element when there is none).
 */
function adopt(value, parent, key, holder) {
  const raw = rawOf(value);
  if (!wrappable(raw)) {
    return raw;
  }
  let meta = metaOf(raw);
  if (meta === undefined) {
    meta = makeReactive(raw, __DEV__ ? parent.path + (parent.array ? '[' + key + ']' : '.' + key) : 'store');
  }
  addHolder(meta, holder !== undefined ? holder : parent);
  if (parent.versioned) {
    meta.versioned = true; // a part put inside a snapshotted one: its writes must reach the snapshot
    addParent(meta, parent);
  }
  return raw;
}

function defineField(meta, key, initial) {
  const state = {value: undefined, signal: null};
  state.value = adopt(initial, meta, key, state);
  meta.fields[key] = state;
  Object.defineProperty(meta.target, key, {
    enumerable: true,
    configurable: true,
    get() {
      const value = state.value;
      if (isTracking()) {
        if (state.signal === null) {
          state.signal = signal(value, __DEV__ ? {name: meta.path + '.' + key, kind: 'store'} : undefined);
        }
        state.signal.value; // eslint-disable-line no-unused-expressions
      } else if (__DEV__) {
        checkUntrackedRead(meta.path + '.' + key, meta.passedTo);
      }
      return __DEV__ ? exposed(value) : value;
    },
    set(next) {
      const value = adopt(next, meta, key, state);
      if (Object.is(value, state.value)) {
        return;
      }
      const previous = metaOf(state.value);
      if (previous !== undefined && previous.holders !== null) {
        previous.holders.delete(state); // no longer held here
      }
      state.value = value;
      if (!meta.versioned) {
        if (state.signal !== null) {
          state.signal.value = value; // the common write: one field, one notification
        }
        return;
      }
      startBatch();
      try {
        if (state.signal !== null) {
          state.signal.value = value;
        }
        changed(meta);
      } finally {
        endBatch();
      }
    },
  });
}

function defineMutators(meta) {
  for (let i = 0; i < MUTATORS.length; i++) {
    const name = MUTATORS[i];
    const method = Array.prototype[name];
    Object.defineProperty(meta.target, name, {
      enumerable: false,
      configurable: true,
      writable: true,
      value: function storeArrayMethod(...args) {
        startBatch();
        try {
          const result = method.apply(meta.target, args);
          adoptItems(meta);
          touchShape(meta);
          if (meta.versioned) {
            changed(meta);
          }
          return exposed(result);
        } finally {
          endBatch();
        }
      },
    });
  }
}

function adoptItems(meta) {
  const target = meta.target;
  for (let i = 0; i < target.length; i++) {
    const value = target[i];
    if (value !== null && typeof value === 'object') {
      target[i] = adopt(value, meta, i);
    }
  }
}

function makeReactive(target, path) {
  const meta = new Meta(target, path);
  Object.defineProperty(target, META, {value: meta, enumerable: false, configurable: false, writable: false});
  if (meta.array) {
    adoptItems(meta);
    defineMutators(meta);
  } else {
    const keys = Object.keys(target);
    for (let i = 0; i < keys.length; i++) {
      defineField(meta, keys[i], target[keys[i]]);
    }
  }
  return meta;
}

// ---- development: the proxy that checks the use ---------------------------------------------------

function warn(meta, message) {
  if (Devtools !== null) {
    Devtools.warnOnce('store:' + meta.path + ':' + message, 'Loom: ' + message);
  }
}

const devHandler = {
  get(target, key, receiver) {
    if (key === RAW) {
      return target;
    }
    const value = Reflect.get(target, key, receiver);
    return typeof value === 'function' ? value : exposed(value);
  },
  set(target, key, value) {
    const meta = target[META];
    if (typeof key !== 'symbol') {
      if (meta.array) {
        warn(
          meta,
          key === 'length'
            ? '`' + meta.path + '.length = ...` is not tracked: use splice.'
            : '`' + meta.path + '[' + key + '] = ...` is not tracked: use setKey(list, ' + key + ', value) or splice.',
        );
      } else if (!hasOwn.call(target, key)) {
        warn(meta, '`' + meta.path + '.' + key + ' = ...` adds a key the store does not track: use setKey(store, ' + JSON.stringify(key) + ', value).');
      }
    }
    return Reflect.set(target, key, value);
  },
  deleteProperty(target, key) {
    if (typeof key !== 'symbol') {
      const meta = target[META];
      warn(meta, '`delete ' + meta.path + '.' + key + '` is not tracked: use deleteKey(store, ' + JSON.stringify(key) + ').');
    }
    return Reflect.deleteProperty(target, key);
  },
};

function devProxyOf(meta) {
  if (meta.proxy === null) {
    meta.proxy = new Proxy(meta.target, devHandler);
  }
  return meta.proxy;
}

// ---- the API ------------------------------------------------------------------------------------

/**
 * Adds or replaces `key` of a store object (tracked, unlike a plain assignment of a new key), or writes an element of a
 * store array.
 */
function setKey(store, key, value) {
  const target = rawOf(store);
  const meta = metaOf(target);
  if (meta === undefined) {
    throw new TypeError('Loom: setKey takes a store object or array');
  }
  if (!meta.array && hasOwn.call(target, key)) {
    target[key] = value; // an existing field: its setter
    return;
  }
  startBatch();
  try {
    if (meta.array) {
      target[key] = adopt(value, meta, key);
    } else {
      defineField(meta, key, value);
    }
    touchShape(meta);
    if (meta.versioned) {
      changed(meta);
    }
  } finally {
    endBatch();
  }
}

/** Removes `key` of a store object, or the element at `key` of a store array. */
function deleteKey(store, key) {
  const target = rawOf(store);
  const meta = metaOf(target);
  if (meta === undefined) {
    throw new TypeError('Loom: deleteKey takes a store object or array');
  }
  if (meta.array) {
    target.splice(Number(key), 1);
    return;
  }
  if (!hasOwn.call(target, key)) {
    return;
  }
  startBatch();
  try {
    delete target[key];
    delete meta.fields[key];
    touchShape(meta);
    if (meta.versioned) {
      changed(meta);
    }
  } finally {
    endBatch();
  }
}

function copyOf(meta) {
  meta.versioned = true;
  if (meta.snapshotVersion === meta.version && meta.snapshot !== null) {
    return meta.snapshot;
  }
  const target = meta.target;
  let copy;
  if (meta.array) {
    copy = new Array(target.length);
    for (let i = 0; i < target.length; i++) {
      copy[i] = copyValue(meta, target[i]);
    }
  } else {
    copy = Object.getPrototypeOf(target) === null ? Object.create(null) : {};
    for (const key in meta.fields) {
      copy[key] = copyValue(meta, meta.fields[key].value); // the stored value: no getter, no subscription
    }
  }
  if (__DEV__) {
    Object.freeze(copy); // a snapshot is read-only: write through the store
  }
  meta.snapshot = copy;
  meta.snapshotVersion = meta.version;
  return copy;
}

function copyValue(parent, value) {
  const child = metaOf(value);
  if (child === undefined) {
    return value;
  }
  addParent(child, parent);
  return copyOf(child);
}

/** A store part as an immutable copy (any other value as it is); subscribes to the whole part while tracking. */
function snapshot(value) {
  const meta = metaOf(rawOf(value));
  if (meta === undefined) {
    return value;
  }
  if (isTracking()) {
    if (meta.versionSignal === null) {
      meta.versionSignal = signal(meta.version, __DEV__ ? {name: meta.path + ' (any change)', kind: 'store'} : undefined);
    }
    meta.versionSignal.value; // eslint-disable-line no-unused-expressions
  }
  return copyOf(meta);
}

/** A store over `initial`, a plain object (turned reactive in place). `options.name` names it in devtools. */
function createStore(initial, options) {
  const raw = rawOf(initial);
  if (Array.isArray(raw)) {
    throw new TypeError('Loom: a store is an object: wrap the list, as in createStore({items: [...]})');
  }
  if (!plainObject(raw)) {
    throw new TypeError('Loom: createStore takes a plain object, got ' + (raw === null ? 'null' : typeof raw));
  }
  const name = options != null && options.name != null ? options.name : 'store';
  if (metaOf(raw) === undefined) {
    makeReactive(raw, name);
  }
  if (__DEV__) {
    Devtools.storeCreated(name, options != null ? options.source : undefined, raw);
  }
  return exposed(raw);
}

/** True for a store (or a nested object or array of one). */
function isStore(value) {
  return metaOf(rawOf(value)) !== undefined;
}

/** Development only: the component a store part was last passed to as a prop, named in the untracked-read error. */
function notePassedTo(value, componentName) {
  const meta = metaOf(rawOf(value));
  if (meta !== undefined) {
    meta.passedTo = componentName;
  }
}

module.exports = {createStore, isStore, snapshot, setKey, deleteKey, notePassedTo};
