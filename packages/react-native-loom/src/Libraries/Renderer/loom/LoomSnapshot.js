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
const records = new Map(); // tag -> {tag, type, nativeType, hash, text, shell, sb, se}
// An app that never calls `capture` must not keep recording (memory, and a digest per update): capture
// stops itself after this many records or this long after being armed.
const MAX_RECORDS = 20000;
const MAX_ARMED_MS = 20000;
let armedAt = 0;

// `snapshot` and `snapshotTrace` are startup settings: read once, then a plain boolean. Not cached
// until the settings object exists (the binding may install after this module loads).
let traceOn = null;

/** True when trace lines are wanted. Callers that build a message guard on this so an off trace costs nothing. */
function tracing() {
  if (traceOn === null) {
    const ui = host();
    const settings = ui != null ? ui.loomSettings : null;
    if (settings == null) {
      return false;
    }
    traceOn = settings.snapshot === true && settings.snapshotTrace === true;
  }
  return traceOn;
}

/** A trace line to the platform log. A no-op, with no JSI call, unless `snapshot` and `snapshotTrace` are on. */
function trace(message) {
  if (tracing()) {
    const ui = host();
    if (typeof ui.loomSnapshotTrace === 'function') {
      ui.loomSnapshotTrace(message);
    }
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
 * order, `style` flattened, functions as `f`, `children`/`ref`/`nativeID` ignored, nested values recursed.
 * With the view config's `validAttributes`, only the props that reach native are digested, as the
 * snapshot only replays those: a JS-only prop can be any size (a list host's `data`, its controller), and
 * digesting one walked the whole data set on every capture and every hydration.
 */
const DIGEST_BUDGET = 20000;

function digestProps(props, validAttributes) {
  // A bound on the values visited: the depth limit alone still walks a wide object graph (a controller reachable
  // from a prop no view config names) for minutes. The same props always stop at the same value, so capture and
  // hydration still agree.
  let budget = DIGEST_BUDGET;
  const feedValue = (hash, value, styleSlot, depth) => {
    if (--budget < 0) {
      return hash;
    }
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
      // Not part of the digest: Reanimated numbers every animated view with a module counter, so the id
      // depends on how many components rendered before it. Hydration writes the current id onto the view.
      if (key === 'nativeID' && depth === 0) {
        continue;
      }
      if (depth === 0 && validAttributes != null && !validAttributes[key]) {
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
 * The shell marker a host node carries (`<LoomShell>`): `{id, color}` (`color` the processed placeholder color, null when none) or null. A JS-only prop, so it never reaches native; native reads it from the capture row.
 */
function shellOf(props) {
  const id = props != null ? props.loomShell : undefined;
  if (typeof id !== 'string') {
    return null;
  }
  const color = props.loomShellColor;
  return {id, color: typeof color === 'number' ? color : null};
}

// The reconciler's root fiber for a surface (set by LoomRenderer): capture reads the Suspense boundaries
// from it, because a boundary is not a host node and so never reaches the host config.
let rootFiberGetter = null;

function setRootFiberGetter(getter) {
  rootFiberGetter = getter;
}

// Fiber tags (stable across the reconciler versions this renderer supports).
const FIBER_HOST_COMPONENT = 5;
const FIBER_HOST_TEXT = 6;
const FIBER_SUSPENSE = 13;

/** The native tags of the host nodes directly under `fiber` and its siblings (not inside another host node). */
function topHostTags(fiber, out) {
  for (let current = fiber; current !== null; current = current.sibling) {
    if (current.tag === FIBER_HOST_COMPONENT || current.tag === FIBER_HOST_TEXT) {
      const instance = current.stateNode;
      if (instance != null && typeof instance.nativeTag === 'number') {
        out.push(instance.nativeTag);
      }
    } else if (current.child !== null) {
      topHostTags(current.child, out);
    }
  }
}

/**
 * Every settled Suspense boundary of the tree as the list of host tags directly inside it, outer
 * boundaries before inner ones. (react-native-screens wraps each screen in one, through react-freeze.)
 */
function collectBoundaries(rootFiber) {
  const boundaries = [];
  const walk = fiber => {
    for (let current = fiber; current !== null; current = current.sibling) {
      if (current.tag === FIBER_SUSPENSE && current.memoizedState === null && current.child !== null) {
        const hosts = [];
        topHostTags(current.child, hosts);
        boundaries.push(hosts);
      }
      if (current.child !== null) {
        walk(current.child);
      }
    }
  };
  if (rootFiber != null && rootFiber.child != null) {
    walk(rootFiber.child);
  }
  return boundaries;
}

/** The number of native nodes `fiber` puts directly into its host parent (a `LoomTextSlot` counts what it holds). */
function hostCount(fiber) {
  if (fiber.tag === FIBER_HOST_COMPONENT || fiber.tag === FIBER_HOST_TEXT) {
    const instance = fiber.stateNode;
    if (instance == null || instance.isSlot !== true) {
      return 1;
    }
  }
  let count = 0;
  for (let child = fiber.child; child !== null; child = child.sibling) {
    count += hostCount(child);
  }
  return count;
}

const HOLE_COUNTS = '\u001f';
const HOLE_KIND = 2; // LoomBlock.js HOLE

/**
 * A block's holes put a varying number of native nodes into its inner nodes. Hydration must know where each hole's
 * nodes end, so the record of every inner node with holes carries their counts, in child order, after its type:
 * `RCTView\u001f2,0`. An unfolded replay reads only the type before the separator.
 */
function annotateBlocks(rootFiber) {
  const walk = fiber => {
    for (let current = fiber; current !== null; current = current.sibling) {
      const block = current.tag === FIBER_HOST_COMPONENT && current.stateNode != null ? current.stateNode : null;
      if (block !== null && block.block !== undefined && block.block.nodes != null) {
        const counts = [];
        for (let child = current.child; child !== null; child = child.sibling) {
          counts[child.index] = hostCount(child);
        }
        const nodes = block.block.nodes;
        for (let i = 0; i < nodes.length; i++) {
          const kids = nodes[i].children;
          if (kids == null || nodes[i].kind === HOLE_KIND) {
            continue;
          }
          let held = null;
          for (let k = 0; k < kids.length; k++) {
            if (kids[k].kind === HOLE_KIND) {
              (held || (held = [])).push(counts[kids[k].hole] || 0);
            }
          }
          if (held !== null) {
            const tag = block.tags === null ? block.nativeTag + 2 * i : block.tags[i];
            const entry = records.get(tag);
            if (entry !== undefined && typeof entry.type === 'string' && entry.type.indexOf(HOLE_COUNTS) < 0) {
              entry.type = entry.type + HOLE_COUNTS + held.join(',');
            }
          }
        }
      }
      if (current.child !== null) {
        walk(current.child);
      }
    }
  };
  if (rootFiber != null && rootFiber.child != null) {
    walk(rootFiber.child);
  }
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

/** The props a host type sends to native (its view config's `validAttributes`), or null when unknown. */
function validAttributesOf(type) {
  return type != null && type.viewConfig != null ? type.viewConfig.validAttributes : null;
}

/** One host node was placed (or a raw text node). */
function record(node) {
  if (capturing === false || stillCapturing() === false) {
    return;
  }
  if (node.type === undefined) {
    records.set(node.nativeTag, {tag: node.nativeTag, type: null, nativeType: null, hash: 0, text: node.text, shell: null, sb: 0, se: 0});
    return;
  }
  noteUnsafe(node);
  records.set(node.nativeTag, {
    tag: node.nativeTag,
    // What React passes as the host type (`LoomText` for an elided Text) and what the node really is.
    type: node.hostType !== undefined ? node.hostType : node.type.name,
    nativeType: node.type.name,
    hash: digestProps(node.currentProps, validAttributesOf(node.type)),
    text: null,
    shell: shellOf(node.currentProps),
    sb: 0,
    se: 0,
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
    records.set(node.nativeTag, {tag: node.nativeTag, type: null, nativeType: null, hash: 0, text: node.text, shell: null, sb: 0, se: 0});
    return;
  }
  const existing = records.get(node.nativeTag);
  if (existing !== undefined) {
    noteUnsafe(node);
    existing.hash = digestProps(node.currentProps, validAttributesOf(node.type));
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
    if (tracing()) {
      trace('capture skipped: unsupported prop ' + unsafeReason + ' route=' + routeKey);
    }
    if (__DEV__) {
      const Devtools = require('./LoomDevtools');
      Devtools.emit('snapshot:capture-refused', {route: routeKey, prop: unsafeReason});
      Devtools.warnOnce(
        'capture-refused:' + routeKey,
        'Loom: no snapshot is captured for "' + routeKey + '" because ' + unsafeReason + ' cannot be replayed faithfully. ' +
          'Remove that prop from the first screen, or wrap the region in <LoomShell> so it is stored as a placeholder.',
      );
    }
    unsafeReason = null;
    records.clear();
    capturing = false;
    if (typeof ui.loomSnapshotDisable === 'function') {
      ui.loomSnapshotDisable(routeKey, true);
    }
    return;
  }
  // A Suspense boundary is marked on its first host node (`sb`, opens before it) and on its last (`se`,
  // closes after it): hydration rebuilds the boundary from those two marks.
  if (rootFiberGetter !== null) {
    annotateBlocks(rootFiberGetter(activeRootTag));
    const boundaries = collectBoundaries(rootFiberGetter(activeRootTag));
    for (let i = 0; i < boundaries.length; i++) {
      const hosts = boundaries[i];
      const first = hosts.length > 0 ? records.get(hosts[0]) : undefined;
      const last = hosts.length > 0 ? records.get(hosts[hosts.length - 1]) : undefined;
      if (first !== undefined && last !== undefined) {
        first.sb++;
        last.se++;
      }
    }
  }
  const list = [];
  for (const entry of records.values()) {
    list.push([entry.tag, entry.type, entry.nativeType, entry.hash, entry.text, entry.shell, entry.sb, entry.se]);
  }
  records.clear();
  capturing = false;
  const maxAgeMs = options != null && typeof options.maxAgeMs === 'number' ? options.maxAgeMs : 0;
  if (__DEV__) {
    require('./LoomDevtools').emit('snapshot:capture', {route: routeKey, nodes: list.length});
  }
  ui.loomSnapshotCapture(activeRootTag, routeKey, list, maxAgeMs);
}

/** Forgets the route's snapshot now (a screen the app knows is not worth replaying). */
function disable(routeKey) {
  const ui = host();
  if (ui != null && typeof ui.loomSnapshotDisable === 'function') {
    ui.loomSnapshotDisable(routeKey);
  }
}

/** Deletes every stored snapshot (a logout, or a content reset the app knows about). */
function clearAll() {
  const ui = host();
  if (ui != null && typeof ui.loomSnapshotClearAll === 'function') {
    ui.loomSnapshotClearAll();
  }
}

/**
 * Names the app's variant (a theme, a plan): snapshots are kept per variant. The key is saved and
 * applies from the next launch's replay; a capture records the variant set when it runs. Keep the
 * set of keys small (each is a file, at most four per screen).
 */
function setVariant(key) {
  const ui = host();
  if (ui != null && typeof ui.loomSnapshotSetVariant === 'function') {
    ui.loomSnapshotSetVariant(key == null ? '' : String(key));
  }
}

/** `clearAll` for a content change: the reason shows in the trace. */
function invalidate(reason) {
  const ui = host();
  if (ui != null && typeof ui.loomSnapshotInvalidate === 'function') {
    ui.loomSnapshotInvalidate(String(reason));
  }
}

/** What the store holds: `{launchRoute, variant, bundled, lastLaunch, routes: [{route, disabled, variants: [...]}]}`, or null when snapshots are unavailable. */
function status() {
  const ui = host();
  return ui != null && typeof ui.loomSnapshotList === 'function' ? ui.loomSnapshotList() : null;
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

// Dehydrated Suspense boundaries claimed but not yet hydrated (or cleared): React hydrates their
// content in later passes, so the tree is still being hydrated while any is open.
let pendingBoundaries = 0;

function boundaryClaimed() {
  pendingBoundaries++;
}

function boundaryResolved() {
  if (pendingBoundaries > 0) {
    pendingBoundaries--;
  }
}

/** True from the moment a hydration tree is consumed until React has hydrated the container and every boundary. */
function isHydrating() {
  return hydrating || pendingBoundaries > 0;
}

function setHydrating(value) {
  hydrating = value === true;
  if (!hydrating && value !== true) {
    // A new hydration (or a client-render fallback) starts from no open boundaries.
  }
}

function isCapturing() {
  return capturing;
}

module.exports = {
  trace,
  tracing,
  arm,
  record,
  refresh,
  capture,
  disable,
  clearAll,
  setVariant,
  invalidate,
  status,
  isHydrating,
  boundaryClaimed,
  boundaryResolved,
  setRootFiberGetter,
  collectBoundaries,
  isReplayed,
  setReplayed,
  setHydrating,
  isCapturing,
  isSnapshotEnabled,
  digestProps,
  validAttributesOf,
  flattenStyle,
  unsafePropName,
};
