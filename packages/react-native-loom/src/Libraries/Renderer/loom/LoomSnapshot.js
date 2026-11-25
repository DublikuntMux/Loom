/**
 * First-screen snapshots: the JS side. While armed, every host node the renderer places leaves a
 * record here (its tag, JS host type and a digest of the JS-form props); `capture(routeKey)` hands
 * those records to native, which merges them into the tree it exported and saves the snapshot.
 *
 * A signal of the JS renderer's own structures is not enough for hydration: `canHydrateInstance`
 * compares the *JS* props digest, which is what this file computes.
 *
 * Off unless the `snapshot` setting is on, and inert while off: `record`/`refresh` are one boolean
 * test each.
 */
'use strict';

const {STYLE_ID_KEY, getRegisteredStyle} = require('./LoomStyleIds');
const {isSignal} = require('./LoomSignals');

let capturing = false;
let hydrating = false;
let activeRootTag = 0;
const records = new Map(); // tag -> {tag, type, nativeType, hash, text, shell}
// An app that never calls `capture` must not keep recording (memory, and a digest per update): capture
// stops itself after this many records or this long after being armed.
const MAX_RECORDS = 20000;
const MAX_ARMED_MS = 20000;
let armedAt = 0;

/** A trace line to the platform log (only with `snapshot` and `snapshotTrace` on, native side). */
function trace(message) {
  const ui = host();
  if (ui != null && typeof ui.loomSnapshotTrace === 'function') {
    ui.loomSnapshotTrace(message);
  }
}

function host() {
  return global.nativeFabricUIManager;
}

function isSnapshotEnabled() {
  const ui = host();
  const settings = ui != null ? ui.loomSettings : null;
  return settings != null && settings.snapshot === true;
}

/** `style` the way the writer sees it: layers flattened in order, registered styles resolved. */
function flattenStyle(style, out) {
  if (style == null) {
    return out;
  }
  if (Array.isArray(style)) {
    for (let i = 0; i < style.length; i++) {
      flattenStyle(style[i], out);
    }
    return out;
  }
  if (typeof style !== 'object') {
    return out;
  }
  const id = style[STYLE_ID_KEY];
  const source = id !== undefined ? getRegisteredStyle(id) : style;
  for (const key in source) {
    out[key] = source[key];
  }
  return out;
}

function feed(hash, text) {
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i) & 0xff;
    hash = Math.imul(hash, 16777619);
  }
  return hash;
}

/**
 * A 32-bit FNV-1a of a stable serialization of `props` as the JS host holds them: keys in object
 * order, `style` flattened, functions as `f`, `children`/`ref` ignored, nested values recursed.
 */
function digestProps(props) {
  const feedValue = (hash, value, styleSlot, depth) => {
    // A signal prop is what the record saw once resolved: its current value.
    if (isSignal(value)) {
      value = value.peek();
    }
    if (value === null || value === undefined) {
      return feed(hash, 'null');
    }
    switch (typeof value) {
      case 'function':
        return feed(hash, 'f');
      case 'number':
        return feed(hash, 'n' + value);
      case 'string':
        return feed(hash, 's' + value.length + ':' + value);
      case 'boolean':
        return feed(hash, value ? 'true' : 'false');
      default:
        break;
    }
    if (depth > 8) {
      return feed(hash, '#'); // a cycle or an object graph no host prop should carry
    }
    if (Array.isArray(value)) {
      let next = feed(hash, '[');
      for (let i = 0; i < value.length; i++) {
        next = feedValue(next, value[i], false, depth + 1);
      }
      return feed(next, ']');
    }
    let next = feed(hash, '{');
    for (const key in value) {
      if (key === 'children' || key === 'ref') {
        continue;
      }
      if (key === 'style' && styleSlot) {
        next = feedValue(next, flattenStyle(value[key], {}), false, depth + 1);
        continue;
      }
      next = feed(next, key + '=');
      next = feedValue(next, value[key], false, depth + 1);
    }
    return feed(next, '}');
  };
  return feedValue(2166136261, props, true, 0) >>> 0;
}

/**
 * The name of a prop whose value a JSON snapshot cannot carry, or null. A host object (Nitro hybrid
 * objects, shared values, class instances) or any object holding functions would be stored as a
 * plain object with nulls, and replaying it makes the native view's props parse throw (which kills
 * the surface). Top-level functions are event handlers and never reach native, so they are fine.
 */
function unsafePropName(props, validAttributes) {
  if (props == null) {
    return null;
  }
  const unsafeValue = (value, depth) => {
    if (value === null || value === undefined) {
      return false;
    }
    if (isSignal(value)) {
      value = value.peek();
      if (value === null || value === undefined) {
        return false;
      }
    }
    const kind = typeof value;
    if (kind === 'function') {
      return depth > 0;
    }
    if (kind !== 'object') {
      return false;
    }
    if (depth > 6) {
      return true;
    }
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        if (unsafeValue(value[i], depth + 1)) {
          return true;
        }
      }
      return false;
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      return true;
    }
    for (const key in value) {
      if (unsafeValue(value[key], depth + 1)) {
        return true;
      }
    }
    return false;
  };
  for (const key in props) {
    if (key === 'children' || key === 'ref') {
      continue;
    }
    // Only what reaches native matters: a prop the view config does not declare (a ScrollView's
    // `refreshControl` element, a JS-only option) is never sent, so it is not in the snapshot.
    if (validAttributes != null && !validAttributes[key]) {
      continue;
    }
    if (unsafeValue(props[key], 0)) {
      return key;
    }
  }
  return null;
}

/**
 * The shell marker a host node carries (`<LoomShell>`): `{id, color}` (`color` null when the app gave
 * none) or null. A JS-only prop, so it never reaches native; native reads it from the capture row.
 */
function shellOf(props) {
  const id = props != null ? props.loomShell : undefined;
  if (typeof id !== 'string') {
    return null;
  }
  const color = props.loomShellColor;
  return {id, color: typeof color === 'string' ? color : null};
}

let unsafeReason = null;

function noteUnsafe(node) {
  if (unsafeReason !== null || node.currentProps == null) {
    return;
  }
  const config = node.type.viewConfig;
  const name = unsafePropName(node.currentProps, config != null ? config.validAttributes : null);
  if (name !== null) {
    unsafeReason = (node.hostType !== undefined ? node.hostType : node.type.name) + '.' + name;
  }
}

/** Arms capture for a root: the first render of a root with no hydration tree (see LoomRenderer). */
function arm(rootTag) {
  activeRootTag = rootTag;
  if (capturing || !isSnapshotEnabled()) {
    return;
  }
  capturing = true;
  armedAt = Date.now();
  unsafeReason = null;
  records.clear();
}

/** True while recording is allowed; stops (and frees) an armed capture that was never collected. */
function stillCapturing() {
  if (records.size > MAX_RECORDS || Date.now() - armedAt > MAX_ARMED_MS) {
    capturing = false;
    records.clear();
    return false;
  }
  return true;
}

/** One host node was placed (or a raw text node). */
function record(node) {
  if (capturing === false || stillCapturing() === false) {
    return;
  }
  if (node.type === undefined) {
    records.set(node.nativeTag, {tag: node.nativeTag, type: null, nativeType: null, hash: 0, text: node.text, shell: null});
    return;
  }
  noteUnsafe(node);
  records.set(node.nativeTag, {
    tag: node.nativeTag,
    // What React passes as the host type (`LoomText` for an elided Text) and what the node really is.
    type: node.hostType !== undefined ? node.hostType : node.type.name,
    nativeType: node.type.name,
    hash: digestProps(node.currentProps),
    text: null,
    shell: shellOf(node.currentProps),
  });
}

/** A placed node changed: its record must match what hydration will compare. */
function refresh(node) {
  if (capturing === false || stillCapturing() === false) {
    return;
  }
  if (node.type === undefined) {
    const existing = records.get(node.nativeTag);
    if (existing !== undefined) {
      existing.text = node.text;
      return;
    }
    records.set(node.nativeTag, {tag: node.nativeTag, type: null, nativeType: null, hash: 0, text: node.text, shell: null});
    return;
  }
  const existing = records.get(node.nativeTag);
  if (existing !== undefined) {
    noteUnsafe(node);
    existing.hash = digestProps(node.currentProps);
    existing.shell = shellOf(node.currentProps);
  }
}

/**
 * Captures the current screen under `routeKey`. A no-op (and it clears the records) when the
 * setting is off, nothing was armed, or the caller marks the screen `sensitive`.
 */
function capture(routeKey, options) {
  const ui = host();
  const sensitive = options != null && options.sensitive === true;
  if (
    capturing === false ||
    sensitive === true ||
    !isSnapshotEnabled() ||
    ui == null ||
    typeof ui.loomSnapshotCapture !== 'function'
  ) {
    capturing = false;
    records.clear();
    return;
  }
  if (unsafeReason !== null) {
    // A node this screen holds cannot be replayed faithfully: no snapshot for the route (and an older
    // one is dropped), so a launch never replays something that cannot be rebuilt.
    trace('capture skipped: unsupported prop ' + unsafeReason + ' route=' + routeKey);
    unsafeReason = null;
    records.clear();
    capturing = false;
    if (typeof ui.loomSnapshotDisable === 'function') {
      ui.loomSnapshotDisable(routeKey);
    }
    return;
  }
  const list = [];
  for (const entry of records.values()) {
    list.push([entry.tag, entry.type, entry.nativeType, entry.hash, entry.text, entry.shell]);
  }
  records.clear();
  capturing = false;
  const maxAgeMs = options != null && typeof options.maxAgeMs === 'number' ? options.maxAgeMs : 0;
  ui.loomSnapshotCapture(activeRootTag, routeKey, list, maxAgeMs);
}

/** Forgets the route's snapshot now (a screen the app knows is not worth replaying). */
function disable(routeKey) {
  const ui = host();
  if (ui != null && typeof ui.loomSnapshotDisable === 'function') {
    ui.loomSnapshotDisable(routeKey);
  }
}

/**
 * True when this launch's first surface was replayed from a snapshot (the native tree is already on
 * screen before React runs). Apps with their own JS splash read this to skip showing it over the
 * replayed screen. Constant after the first render; false when snapshots are off or nothing replayed.
 */
let replayedLaunch = false;

function setReplayed(value) {
  replayedLaunch = value === true;
}

function isReplayed() {
  return replayedLaunch;
}

/** True from the moment a hydration tree is consumed until React commits the hydrated container. */
function isHydrating() {
  return hydrating;
}

function setHydrating(value) {
  hydrating = value === true;
}

function isCapturing() {
  return capturing;
}

module.exports = {
  trace,
  arm,
  record,
  refresh,
  capture,
  disable,
  isHydrating,
  isReplayed,
  setReplayed,
  setHydrating,
  isCapturing,
  isSnapshotEnabled,
  digestProps,
  flattenStyle,
  unsafePropName,
};
