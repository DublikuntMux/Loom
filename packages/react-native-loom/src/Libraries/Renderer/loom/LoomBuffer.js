/**
 * The commit buffer and its writer: opcodes, definitions, string interning,
 * props blocks and style sections. Plain functions over module state, so a
 * template component can write the same entries (see the plan, "Extension
 * points").
 *
 * Two arrays go to native per commit: `defs` (every definition first needed
 * since the last commit) and `buf` (the ops). Native reads all of `defs` before
 * the first op, so a definition is always known by the time an op uses it.
 */
'use strict';

const {inBoundUpdates} = require('./LoomListHost');
const LoomRNContract = require('./LoomRNContract');
const {deepDiffer, processColor} = LoomRNContract;
const {STYLE_ID_KEY, getRegisteredStyle} = require('./LoomStyleIds');

// Opcodes. 14 and above are reserved (templates).
const OP_DEFINE_KEY = 1;
const OP_DEFINE_TYPE = 2;
const OP_DEFINE_STRING = 3;
const OP_DEFINE_STYLE = 4;
const OP_CREATE = 5;
const OP_CREATE_TEXT = 6;
const OP_UPDATE = 7;
const OP_TEXT = 8;
const OP_APPEND = 9;
const OP_INSERT = 10;
const OP_REMOVE = 11;
const OP_HIDE = 12;
const OP_UNHIDE = 13;
/** Hydration: the replayed node `tag` takes the instance `handle` (see LoomSnapshot / LoomHostConfig). */
const OP_ADOPT = 14;
// Templates (LoomCommitFormat.h): the static part of a folded tree, defined once and expanded natively per instance.
const OP_DEFINE_TEMPLATE = 15;
const OP_INSTANTIATE = 16;
// LoomList (LoomCommitFormat.h): the list's settings, its data splices, its native-row records and its commands.
// Loom's signals (LoomSignals.js), read here without importing it: a signal the tree left in a value is written as
// its current value (an item-scoped signal of a LoomList cell, which native binds itself).
const IS_SIGNAL = Symbol.for('react-native-loom.signal');
const unwrapSignal = value => (value !== null && typeof value === 'object' && value[IS_SIGNAL] === true ? value.peek() : value);

const OP_LIST_CONFIG = 17;
const OP_LIST_SPLICE = 18;
const OP_LIST_FIELDS = 19;
const OP_LIST_COMMAND = 20;
const OP_LIST_TEMPLATE = 21;
const OP_LIST_CELL = 22;
const OP_LIST_SIGNAL = 23;

// Entry kinds, in the low 3 bits of an entry's first slot.
const K_NUMBER = 0;
const K_TRUE = 1;
const K_FALSE = 2;
const K_RESET = 3;
const K_STRING = 4;
const K_SIDE = 5;
const K_STYLE_REF = 6;

/** The buffer format's version; native's is `loomProtocolVersion` (LoomCommitFormat.h `kProtocolVersion`). */
const PROTOCOL_VERSION = 1;

const MAX_STRINGS = 4096;
const MAX_STRING_LENGTH = 32;
const MAX_COLORS = 512;

let buf = new Float64Array(4096);
let len = 0;
// `buf.length`, kept here: a typed array's length is a native getter call in Hermes, and `put` runs per word.
let cap = 4096;
let defs = new Float64Array(256);
let defsLen = 0;

/** Values that aren't numbers: text, fibers, objects, arrays, long strings. */
const side = [];

const keyIds = new Map();
const stringIds = new Map();
let typeCount = 0;
let templateCount = 0;
const styleDefined = new Uint8Array(4097);
let inStyleDefinition = false;

// Attributes of the style object, shared by every type: name -> key ID (0: not a style attribute). Filled on
// first use from the style attribute sets of the registered types (`sources`).
// Loom's own style keys, taken by every view: `transition` (LoomTransitions.cpp) animates its changes natively;
// `when` (LoomRendererQueries.cpp) applies styles by the parent's laid-out size.
// `':pressed'` and the other state keys (LoomRendererQueries.cpp) apply a style while the view is in that state.
const LOOM_STYLE = {
  transition: true,
  when: {process: processWhen},
  ':pressed': {process: processStateStyle},
  ':focused': {process: processStateStyle},
  ':hovered': {process: processStateStyle},
  ':focusWithin': {process: processStateStyle},
  ':disabled': {process: processStateStyle},
  ':selected': {process: processStateStyle},
  ':checked': {process: processStateStyle},
  ':placeholderShown': {process: processStateStyle},
  ':stuck': {process: processStateStyle},
};
const processedWhen = new WeakMap();
const processedState = new WeakMap();
const styleTable = {attrs: Object.create(null), process: Object.create(null), sources: [{valid: LOOM_STYLE, owner: 'Loom'}]};

const colorCache = new Map();
const diffOptions = {unsafelyIgnoreFunctions: true};
let loomCommit = null;

function grow(array, size) {
  const grown = new Float64Array(Math.max(array.length * 2, size));
  grown.set(array);
  return grown;
}

/** Makes room for `words` more words in `buf`. */
function reserve(words) {
  if (len + words > cap) {
    buf = grow(buf, len + words);
    cap = buf.length;
  }
}

function put(value) {
  if (len === cap) {
    buf = grow(buf, 0);
    cap = buf.length;
  }
  buf[len++] = value;
}

function putDefs(a, b, c) {
  if (defsLen + 3 > defs.length) {
    defs = grow(defs, 0);
  }
  defs[defsLen++] = a;
  defs[defsLen++] = b;
  defs[defsLen++] = c;
}

function sideIndex(value) {
  return side.push(value) - 1;
}

function defineKey(name) {
  let id = keyIds.get(name);
  if (id === undefined) {
    id = keyIds.size + 1;
    keyIds.set(name, id);
    putDefs(OP_DEFINE_KEY, id, sideIndex(name));
  }
  return id;
}

// A type's attribute tables (LoomTypes.js `getType`) start empty: each prop name is looked up in the view config
// the first time it is written, so only the keys a screen sets are defined. 0 marks a name that is not an attribute.

/** True for a nested attribute set: an object of attributes rather than one attribute's options. */
function isNestedSet(config) {
  return typeof config === 'object' && config !== null && typeof config.process !== 'function' && typeof config.diff !== 'function';
}

/** The attribute's `config`, or null for one this renderer does not take. */
function usableConfig(config, owner, name) {
  if (!config || isNestedSet(config)) {
    return null;
  }
  return config;
}

/** The key ID marking a nested attribute set: its value's keys are props of their own (`writeNested`). */
const NESTED = -1;

/** Resolves a prop name of `type`; returns its key ID, 0, or NESTED. */
function resolveKey(type, name) {
  if (name !== 'style' && isNestedSet(type.valid[name])) {
    // As in Fabric: the set's keys go to the native view as top-level props, each with the set's own options.
    type.nested[name] = {valid: type.valid[name], attrs: Object.create(null), process: Object.create(null)};
    type.attrs[name] = NESTED;
    return NESTED;
  }
  const config = name === 'style' ? null : usableConfig(type.valid[name], type.name, name);
  let id = 0;
  if (config !== null) {
    id = defineKey(name);
    if (typeof config === 'object') {
      if (typeof config.process === 'function') {
        type.process[name] = config.process;
      }
      const diff = config.diff;
      if (
        typeof diff === 'function' &&
        diff !== LoomRNContract.insetsDiffer &&
        diff !== LoomRNContract.pointsDiffer &&
        diff !== LoomRNContract.sizesDiffer &&
        diff !== LoomRNContract.matricesDiffer
      ) {
        type.diffs[name] = diff;
      }
    }
  }
  type.attrs[name] = id;
  return id;
}

/** Takes in one style attribute set for `name`: the key if it is an attribute there, and its `process` if any. */
function mergeStyleSource(source, name, id) {
  const config = usableConfig(source.valid[name], source.owner, name);
  if (config === null) {
    return id;
  }
  if (typeof config === 'object' && typeof config.process === 'function') {
    styleTable.process[name] = config.process;
  }
  return id !== 0 ? id : defineKey(name);
}

/** Resolves a style attribute name; returns its key ID, or 0. A later set's `process` wins, as in Fabric's merge. */
function resolveStyleKey(name) {
  const sources = styleTable.sources;
  let id = 0;
  for (let i = 0; i < sources.length; i++) {
    id = mergeStyleSource(sources[i], name, id);
  }
  styleTable.attrs[name] = id;
  return id;
}

/** Adds a type's style attribute set; the names already resolved take it in too. */
function addStyleSource(valid, owner) {
  const sources = styleTable.sources;
  for (let i = 0; i < sources.length; i++) {
    if (sources[i].valid === valid) {
      return;
    }
  }
  const source = {valid, owner};
  sources.push(source);
  const attrs = styleTable.attrs;
  for (const name in attrs) {
    attrs[name] = mergeStyleSource(source, name, attrs[name]);
  }
}

function defineType(name) {
  putDefs(OP_DEFINE_TYPE, ++typeCount, sideIndex(name));
  return typeCount;
}

/** The string's ID, or -1 when it can't be interned. */
function internString(string) {
  let id = stringIds.get(string);
  if (id === undefined) {
    // A style definition is written into `defs` in one piece, so it can't have
    // a string definition inside it; its strings are interned beforehand.
    if (inStyleDefinition || stringIds.size >= MAX_STRINGS) {
      return -1;
    }
    id = stringIds.size + 1;
    stringIds.set(string, id);
    putDefs(OP_DEFINE_STRING, id, sideIndex(string));
  }
  return id;
}

/** `when` entries with each nested style flattened and its values processed as the same keys at the top level. */
function processWhen(when) {
  if (!Array.isArray(when)) {
    return when; // development reports it (LoomPropCheck)
  }
  let processed = processedWhen.get(when);
  if (processed !== undefined) {
    return processed;
  }
  const flattenStyle = require('../../StyleSheet/flattenStyle').default;
  processed = [];
  for (let i = 0; i < when.length; i++) {
    const entry = when[i];
    if (entry == null || typeof entry !== 'object') {
      processed.push(null);
      continue;
    }
    processed.push({
      minWidth: entry.minWidth,
      maxWidth: entry.maxWidth,
      minHeight: entry.minHeight,
      maxHeight: entry.maxHeight,
      colorScheme: entry.colorScheme,
      reduceMotion: entry.reduceMotion,
      style: processNestedStyle(flattenStyle(entry.style) ?? {}, false),
    });
  }
  processedWhen.set(when, processed);
  return processed;
}

/** A state style (`':pressed': {...}`) flattened, its values processed as the same keys at the top level. */
function processStateStyle(style) {
  if (style == null || typeof style !== 'object') {
    return style; // development reports it (LoomPropCheck)
  }
  let processed = processedState.get(style);
  if (processed === undefined) {
    const flattenStyle = require('../../StyleSheet/flattenStyle').default;
    processed = processNestedStyle(flattenStyle(style) ?? {}, true);
    processedState.set(style, processed);
  }
  return processed;
}

/** Processes the values of a nested style. `transition` is kept for a state (the timing of entering it). */
function processNestedStyle(style, keepTransition) {
  const attrs = styleTable.attrs;
  const processes = styleTable.process;
  const out = {};
  for (const key in style) {
    if (key === 'when' || key.charCodeAt(0) === 58 /* ':' */ || (key === 'transition' && !keepTransition)) {
      continue;
    }
    let keyId = attrs[key];
    if (keyId === undefined) {
      keyId = resolveStyleKey(key);
    }
    if (keyId === 0) {
      continue;
    }
    let value = unwrapSignal(style[key]);
    const process = processes[key];
    if (process !== undefined && value != null) {
      value = processValue(process, value);
    }
    out[key] = value === undefined ? null : value;
  }
  return out;
}

function processValue(process, value) {
  if (process !== processColor || typeof value !== 'string') {
    return process(value);
  }
  let processed = colorCache.get(value);
  if (processed === undefined) {
    if (colorCache.size >= MAX_COLORS) {
      colorCache.clear();
    }
    processed = process(value);
    colorCache.set(value, processed);
  }
  return processed;
}

function putEntry(keyId, kind, value) {
  if (len + 2 > cap) {
    reserve(2);
  }
  buf[len++] = keyId * 8 + kind;
  buf[len++] = value;
}

/** One entry: two slots, `keyId * 8 + kind` and the value. */
function writeEntry(keyId, value) {
  switch (typeof value) {
    case 'number':
      return putEntry(keyId, K_NUMBER, value);
    case 'boolean':
      return putEntry(keyId, value ? K_TRUE : K_FALSE, 0);
    case 'function':
      return putEntry(keyId, K_TRUE, 0);
    case 'undefined':
      return putEntry(keyId, K_RESET, 0);
    case 'string': {
      const id = value.length <= MAX_STRING_LENGTH ? internString(value) : -1;
      return id < 0
        ? putEntry(keyId, K_SIDE, sideIndex(value))
        : putEntry(keyId, K_STRING, id);
    }
    default:
      if (value !== null && value[IS_SIGNAL] === true) {
        // A signal the tree did not resolve (an item-scoped one of a LoomList cell, which native binds): its value.
        return writeEntry(keyId, value.peek());
      }
      return value === null
        ? putEntry(keyId, K_RESET, 0)
        : putEntry(keyId, K_SIDE, sideIndex(value));
  }
}

function writeStyleEntries(style) {
  const attrs = styleTable.attrs;
  const processes = styleTable.process;
  let count = 0;
  for (const key in style) {
    let keyId = attrs[key];
    if (keyId === undefined) {
      keyId = resolveStyleKey(key);
    }
    if (keyId !== 0) {
      let value = unwrapSignal(style[key]);
      const process = processes[key];
      if (process !== undefined && value != null) {
        value = processValue(process, value);
      }
      writeEntry(keyId, value);
      count++;
    }
  }
  return count;
}

/** A registered style, written once into `defs`. */
function defineStyle(id) {
  styleDefined[id] = 1;
  const style = getRegisteredStyle(id);
  for (const key in style) {
    const value = style[key];
    if (typeof value === 'string' && value.length <= MAX_STRING_LENGTH) {
      internString(value);
    }
  }
  const start = len;
  inStyleDefinition = true;
  const count = writeStyleEntries(style);
  inStyleDefinition = false;
  const words = len - start;
  if (defsLen + 3 + words > defs.length) {
    defs = grow(defs, defsLen + 3 + words);
  }
  putDefs(OP_DEFINE_STYLE, id, count);
  defs.set(buf.subarray(start, len), defsLen);
  defsLen += words;
  len = start;
}

/** Walks a style value and writes its layers in order; returns the entry count. */
function writeStyleLayers(style) {
  if (!style || typeof style !== 'object') {
    return 0;
  }
  if (Array.isArray(style)) {
    let count = 0;
    for (let i = 0; i < style.length; i++) {
      count += writeStyleLayers(style[i]);
    }
    return count;
  }
  const id = style[STYLE_ID_KEY];
  if (id === undefined) {
    return writeStyleEntries(style);
  }
  if (styleDefined[id] === 0) {
    defineStyle(id);
  }
  putEntry(0, K_STYLE_REF, id);
  return 1;
}

/** A style section: the entry count, then the entries. */
function writeStyle(style) {
  const countSlot = len;
  put(0);
  // The count first: writing the layers can grow `buf`, and `buf[slot] = f()` would store into the old array.
  const count = writeStyleLayers(style);
  buf[countSlot] = count;
}

/** One prop's entry, as `writeProps` writes it; 1 when written, 0 for a key the type does not take or a null value. */
function writePropEntry(type, key, value) {
  value = unwrapSignal(value);
  if (value == null || key === 'children' || key === 'style') {
    return 0;
  }
  let keyId = type.attrs[key];
  if (keyId === undefined) {
    keyId = resolveKey(type, key);
  }
  if (keyId === 0) {
    return 0;
  }
  if (keyId === NESTED) {
    return writeNested(type, key, value, undefined);
  }
  const process = type.process[key];
  writeEntry(keyId, process !== undefined && typeof value !== 'function' ? processValue(process, value) : value);
  return 1;
}

/** The entries of `props` (not its style), with their count first. */
function writePropEntries(type, props) {
  const countSlot = len;
  put(0);
  let written = 0;
  for (const key in props) {
    written += writePropEntry(type, key, props[key]);
  }
  buf[countSlot] = written;
}

/** An element's dynamic entries in an instance: `dynamic` is `[key, slot, ...]`, its style is sent apart. */
function writeDynamicEntries(type, dynamic, values) {
  const countSlot = len;
  put(0);
  let written = 0;
  for (let i = 0; i < dynamic.length; i += 2) {
    written += writePropEntry(type, dynamic[i], values[dynamic[i + 1]]);
  }
  buf[countSlot] = written;
}

/**
 * Defines a template from `nodes` (LoomBlock.js `templateOf`), in preorder, and returns its ID. Each is
 * `{kind, type, parentIndex, handleSource, flags, props, style, text}`: an element (kind 0) with its static props
 * (entries; `style` is its static style, or undefined when it has none or sends its own), a raw text (kind 1) with its
 * static text, or a skipped node (kind 2). Written like a style definition: into `buf`, then moved to `defs`, so the
 * strings and styles it uses are defined before it.
 */
function defineTemplate(nodes) {
  const id = ++templateCount;
  const start = len;
  put(OP_DEFINE_TEMPLATE);
  put(id);
  put(nodes.length);
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    put(node.kind);
    if (node.kind === 0) {
      put(node.type.id);
      put(node.parentIndex);
      put(node.handleSource);
      put(node.flags);
      writePropEntries(node.type, node.props);
      writeStyle(node.style);
      put(node.text != null ? sideIndex(node.text) : -1);
    } else if (node.kind === 1) {
      put(node.parentIndex);
      put(node.flags);
      put(node.text != null ? sideIndex(node.text) : -1);
    }
  }
  const words = len - start;
  if (defsLen + words > defs.length) {
    defs = grow(defs, defsLen + words);
  }
  defs.set(buf.subarray(start, len), defsLen);
  defsLen += words;
  len = start;
  return id;
}

/** The head of an `INSTANTIATE`; the instance's own words follow (LoomBlock.js `placeTemplate`). */
function writeInstantiate(templateId, baseTag, parentTag, rootHandle) {
  if (len + 5 > cap) {
    reserve(5);
  }
  buf[len++] = OP_INSTANTIATE;
  buf[len++] = templateId;
  buf[len++] = baseTag;
  buf[len++] = parentTag;
  buf[len++] = rootHandle;
}

/** The props block of a `CREATE`. Returns the number of keys in `props`. */
function writeProps(type, props) {
  const countSlot = len;
  put(0);
  let written = 0;
  let total = 0;
  for (const key in props) {
    total++;
    let value = unwrapSignal(props[key]);
    if (value == null || key === 'children' || key === 'style') {
      continue;
    }
    let keyId = type.attrs[key];
    if (keyId === undefined) {
      keyId = resolveKey(type, key);
    }
    if (keyId === NESTED) {
      written += writeNested(type, key, value, undefined);
    } else if (keyId !== 0) {
      const process = type.process[key];
      if (process !== undefined && typeof value !== 'function') {
        value = processValue(process, value);
      }
      writeEntry(keyId, value);
      written++;
    }
  }
  buf[countSlot] = written;
  writeStyle(props.style);
  return total;
}

/** A nested set's value as one object (an array of objects merges like a style). */
function flattenNested(value) {
  value = unwrapSignal(value);
  if (value == null || typeof value !== 'object') {
    return null;
  }
  if (!Array.isArray(value)) {
    return value;
  }
  const out = {};
  for (let i = 0; i < value.length; i++) {
    const part = flattenNested(value[i]);
    if (part != null) {
      Object.assign(out, part);
    }
  }
  return out;
}

/** An inner key of a nested set: its key ID (0 when the set does not list it). */
function nestedKey(set, name) {
  let id = set.attrs[name];
  if (id === undefined) {
    const config = usableConfig(set.valid[name], 'nested', name);
    id = config !== null ? defineKey(name) : 0;
    if (config !== null && typeof config === 'object' && typeof config.process === 'function') {
      set.process[name] = config.process;
    }
    set.attrs[name] = id;
  }
  return id;
}

function writeNestedEntry(set, name, value) {
  const id = nestedKey(set, name);
  if (id === 0) {
    return 0;
  }
  value = unwrapSignal(value);
  if (value === undefined) {
    putEntry(id, K_RESET, 0);
    return 1;
  }
  const process = set.process[name];
  writeEntry(id, process !== undefined && value != null && typeof value !== 'function' ? processValue(process, value) : value);
  return 1;
}

/** The entries of a nested set's value; with `oldValue`, only the keys that changed (and resets for removed ones). */
function writeNested(type, name, newValue, oldValue) {
  const set = type.nested[name];
  const next = flattenNested(newValue);
  const prev = oldValue === undefined ? null : flattenNested(oldValue);
  let written = 0;
  if (next != null) {
    for (const key in next) {
      const value = next[key];
      if (prev != null && key in prev) {
        const before = prev[key];
        if (before === value || (typeof value === 'object' && value !== null && !deepDiffer(before, value, diffOptions))) {
          continue;
        }
      }
      if (value !== undefined || (prev != null && key in prev)) {
        written += writeNestedEntry(set, key, value);
      }
    }
  }
  if (prev != null) {
    for (const key in prev) {
      if (next == null || !(key in next)) {
        written += writeNestedEntry(set, key, undefined);
      }
    }
  }
  return written;
}

/** Writes the entry for a changed prop; false when an object or function didn't change. */
function writeChanged(type, key, keyId, oldValue, newValue) {
  newValue = unwrapSignal(newValue);
  if (typeof newValue === 'function') {
    if (typeof oldValue === 'function') {
      return false;
    }
  } else if (newValue !== null && typeof newValue === 'object') {
    const differ = type.diffs[key];
    if (differ !== undefined ? !differ(oldValue, newValue) : !deepDiffer(oldValue, newValue, diffOptions)) {
      return false;
    }
  }
  const process = type.process[key];
  if (process !== undefined && newValue != null && typeof newValue !== 'function') {
    newValue = processValue(process, newValue);
  }
  writeEntry(keyId, newValue);
  return true;
}

// Core view and text types: their props never reach a component descriptor of their own, so their
// style can be sent as a delta (see `writeStyleDelta`).
const DELTA_TYPES = new Set(['RCTView', 'RCTText', 'RCTVirtualText']);

/** True when `key` is set by a style layer that comes after the layer that changed. */
function laterLayerHasKey(layer, key) {
  if (!layer) {
    return false;
  }
  if (typeof layer !== 'object' || Array.isArray(layer)) {
    return true; // a shape this fast path does not follow: treat as a conflict
  }
  const id = layer[STYLE_ID_KEY];
  return id !== undefined ? key in getRegisteredStyle(id) : key in layer;
}

/**
 * The style change of an `UPDATE` as a delta (only the changed keys), for the common shapes: the
 * old and new style are one plain object each, or arrays of the same length that differ in one
 * layer, which is a plain object in both and sets no changed key in a later layer. The count slot
 * is `-(count + 2)` (native adds the entries to the node's baseline style). Returns 0 when the style
 * must be written in full, 1 when a delta was written, 2 when nothing about the style changed.
 */
function writeStyleDelta(oldStyle, newStyle) {
  let from = oldStyle;
  let to = newStyle;
  let next = -1; // the index of the first layer after the changed one, in an array
  if (Array.isArray(newStyle)) {
    if (!Array.isArray(oldStyle) || oldStyle.length !== newStyle.length) {
      return 0;
    }
    let changed = -1;
    for (let i = 0; i < newStyle.length; i++) {
      if (oldStyle[i] !== newStyle[i]) {
        if (changed !== -1) {
          return 0;
        }
        changed = i;
      }
    }
    if (changed === -1) {
      return 2;
    }
    from = oldStyle[changed];
    to = newStyle[changed];
    next = changed + 1;
  }
  if (
    !from ||
    !to ||
    typeof from !== 'object' ||
    typeof to !== 'object' ||
    Array.isArray(from) ||
    Array.isArray(to) ||
    from[STYLE_ID_KEY] !== undefined ||
    to[STYLE_ID_KEY] !== undefined
  ) {
    return 0;
  }
  const attrs = styleTable.attrs;
  for (const key in from) {
    if (!(key in to) && (attrs[key] !== undefined ? attrs[key] : resolveStyleKey(key)) !== 0) {
      return 0; // a removed key may fall back to an earlier layer: send the whole section
    }
  }
  const later = next === -1 ? 0 : newStyle.length - next;
  let count = 0;
  for (const key in to) {
    if (from[key] !== to[key] && (attrs[key] !== undefined ? attrs[key] : resolveStyleKey(key)) !== 0) {
      for (let i = 0; i < later; i++) {
        if (laterLayerHasKey(newStyle[next + i], key)) {
          return 0;
        }
      }
      count++;
    }
  }
  if (count === 0) {
    return 2;
  }
  const countSlot = len;
  put(-(count + 2));
  const processes = styleTable.process;
  for (const key in to) {
    const value = to[key];
    if (from[key] !== value) {
      const keyId = attrs[key];
      if (keyId !== 0) {
        const process = processes[key];
        writeEntry(keyId, process !== undefined && value != null ? processValue(process, value) : value);
      }
    }
  }
  return 1;
}

/** An `UPDATE` op for `instance`; nothing is written if no prop and no style changed. */
function writeUpdate(instance, oldProps, newProps) {
  if (inBoundUpdates()) {
    // A LoomList catch-up: native already shows these values (LoomListHost.js `setBoundUpdates`).
    let total = 0;
    for (const key in newProps) {
      total++;
    }
    instance.propCount = total;
    return;
  }
  const type = instance.type;
  const start = len;
  put(OP_UPDATE);
  put(instance.nativeTag);
  const countSlot = len;
  put(0);
  let written = 0;
  let total = 0;
  let existing = 0;
  for (const key in newProps) {
    total++;
    const oldValue = oldProps[key];
    if (oldValue !== undefined || key in oldProps) {
      existing++;
    }
    const newValue = newProps[key];
    if (newValue !== oldValue && key !== 'children' && key !== 'style') {
      let keyId = type.attrs[key];
      if (keyId === undefined) {
        keyId = resolveKey(type, key);
      }
      if (keyId === NESTED) {
        written += writeNested(type, key, newValue, oldValue === undefined ? {} : oldValue);
      } else if (keyId !== 0 && writeChanged(type, key, keyId, oldValue, newValue)) {
        written++;
      }
    }
  }
  if (existing < instance.propCount) {
    for (const key in oldProps) {
      if (key in newProps || key === 'children' || key === 'style') {
        continue;
      }
      let keyId = type.attrs[key];
      if (keyId === undefined) {
        keyId = resolveKey(type, key);
      }
      if (keyId === NESTED) {
        written += writeNested(type, key, undefined, oldProps[key]);
      } else if (keyId !== 0) {
        putEntry(keyId, K_RESET, 0);
        written++;
      }
    }
  }
  instance.propCount = total;
  buf[countSlot] = written;
  if (newProps.style !== oldProps.style) {
    const delta = DELTA_TYPES.has(type.name) ? writeStyleDelta(oldProps.style, newProps.style) : 0;
    if (delta === 0) {
      writeStyle(newProps.style);
    } else if (delta === 2) {
      if (written === 0) {
        len = start;
        return false;
      }
      put(-1);
    }
  } else if (written === 0) {
    len = start;
    return false;
  } else {
    put(-1);
  }
  return true;
}

function writeOp(op, a, b, c) {
  if (len + 4 > cap) {
    reserve(4);
  }
  buf[len++] = op;
  buf[len++] = a;
  if (b !== undefined) {
    buf[len++] = b;
    if (c !== undefined) {
      buf[len++] = c;
    }
  }
}

/**
 * A `CREATE`: `[op, tag, typeId * 4 + flags, handle, parent?, text?]`. Flag 1: `parent` follows and the
 * node is appended to it, so a newly placed subtree needs no `APPEND`. Flag 2: `text` (a side index)
 * follows, the single raw-text child of a text view, which native creates with the tag `tag + 2`.
 */
function writeCreate(tag, typeId, handle, parent, text) {
  if (len + 6 > cap) {
    reserve(6);
  }
  buf[len++] = OP_CREATE;
  buf[len++] = tag;
  buf[len++] = typeId * 4 + (parent !== 0 ? 1 : 0) + (text !== -1 ? 2 : 0);
  buf[len++] = handle;
  if (parent !== 0) {
    buf[len++] = parent;
  }
  if (text !== -1) {
    buf[len++] = text;
  }
}

/** A `CREATE_TEXT`: `[op, tag, textIndex * 2 + hasParent, parent?]`. */
function writeCreateText(tag, text, parent) {
  if (len + 4 > cap) {
    reserve(4);
  }
  buf[len++] = OP_CREATE_TEXT;
  buf[len++] = tag;
  buf[len++] = text * 2 + (parent !== 0 ? 1 : 0);
  if (parent !== 0) {
    buf[len++] = parent;
  }
}

/** True for two arrays of the same length whose elements are identical, or two objects with identical members. */
function sameContents(a, b) {
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) {
        return false;
      }
    }
    return true;
  }
  if (Array.isArray(b)) {
    return false;
  }
  let count = 0;
  for (const key in a) {
    count++;
    if (a[key] !== b[key]) {
      return false;
    }
  }
  for (const key in b) {
    count--;
  }
  return count === 0;
}

/** No prop of `newProps` differs from `oldProps` in a way the writer would write (see `commitUpdate`). */
function sameProps(oldProps, newProps, propCount) {
  let count = 0;
  for (const key in newProps) {
    count++;
    const value = newProps[key];
    const before = oldProps[key];
    if (value === before || key === 'children') {
      continue;
    }
    if (typeof value === 'function' && typeof before === 'function') {
      continue;
    }
    if (!sameContents(before, value)) {
      return false;
    }
  }
  return count === propCount;
}

/** `[17, listTag, n, word...]`: the list's settings, as numbers in the order of LoomListController.cpp `readConfig`. */
function writeListConfig(tag, words) {
  reserve(words.length + 3);
  buf[len++] = OP_LIST_CONFIG;
  buf[len++] = tag;
  buf[len++] = words.length;
  for (let i = 0; i < words.length; i++) {
    buf[len++] = words[i];
  }
}

/** `[18, listTag, start, deleteCount, count, (key, type, flags) * count]`: rows replaced at `start` (plan 4.2). */
function writeListSplice(tag, start, deleteCount, keys, types, flags) {
  const count = keys.length;
  reserve(count * 3 + 5);
  buf[len++] = OP_LIST_SPLICE;
  buf[len++] = tag;
  buf[len++] = start;
  buf[len++] = deleteCount;
  buf[len++] = count;
  for (let i = 0; i < count; i++) {
    buf[len++] = keys[i];
    buf[len++] = types[i];
    buf[len++] = flags[i];
  }
}

/** `[19, listTag, count, (key, side) * count]`: item fields, `{pathKey: value}` each, merged into what native has. */
/**
 * `[19, listTag, count, (key, n, (slot, kind, value) * n)...]`: item fields, merged. `changes[i]` is the item's
 * `[slot, value, slot, value, ...]`; a number or a boolean is written in place (kind 1, 2), a string or an object goes
 * through the side table (kind 3), anything else is null (kind 0). LoomCommitFormat.h `FieldKind`.
 */
function writeListFields(tag, keys, changes) {
  const count = keys.length;
  reserve(3);
  buf[len++] = OP_LIST_FIELDS;
  buf[len++] = tag;
  buf[len++] = count;
  for (let i = 0; i < count; i++) {
    const change = changes[i];
    const n = change.length >> 1;
    reserve(2 + n * 3);
    buf[len++] = keys[i];
    buf[len++] = n;
    for (let j = 0; j < change.length; j += 2) {
      const value = change[j + 1];
      buf[len++] = change[j];
      switch (typeof value) {
        case 'number':
          buf[len++] = 1;
          buf[len++] = value;
          break;
        case 'boolean':
          buf[len++] = 2;
          buf[len++] = value ? 1 : 0;
          break;
        case 'string':
          buf[len++] = 3;
          buf[len++] = sideIndex(value);
          break;
        default:
          if (value !== null && typeof value === 'object') {
            buf[len++] = 3;
            buf[len++] = sideIndex(value);
          } else {
            buf[len++] = 0;
            buf[len++] = 0;
          }
      }
    }
  }
}

/** `[21, listTag, firstIndex, side]`: binding programs, appended at `firstIndex` (LoomListBind.h). */
function writeListTemplate(tag, firstIndex, programs) {
  reserve(4);
  buf[len++] = OP_LIST_TEMPLATE;
  buf[len++] = tag;
  buf[len++] = firstIndex;
  buf[len++] = sideIndex(programs);
}

/** `[22, listTag, slot, cellTag, type, mode, side]`: one cell, `{k: renderedKey, b: bindings}`. */
function writeListCell(tag, slot, cellTag, type, mode, payload) {
  reserve(7);
  buf[len++] = OP_LIST_CELL;
  buf[len++] = tag;
  buf[len++] = slot;
  buf[len++] = cellTag;
  buf[len++] = type;
  buf[len++] = mode;
  buf[len++] = sideIndex(payload);
}

/** `[23, listTag, key, side]`: an item-scoped signal write, `[id, value, deleted]`. */
function writeListSignal(tag, key, payload) {
  reserve(4);
  buf[len++] = OP_LIST_SIGNAL;
  buf[len++] = tag;
  buf[len++] = key;
  buf[len++] = sideIndex(payload);
}

/** `[20, listTag, command, a, b, c]`: scrollToIndex (1), scrollToKey (2), scrollToOffset (3), scrollToEnd (4), scrollToStart (5), reorder settle (6). */
function writeListCommand(tag, command, a, b, c) {
  reserve(6);
  buf[len++] = OP_LIST_COMMAND;
  buf[len++] = tag;
  buf[len++] = command;
  buf[len++] = a;
  buf[len++] = b;
  buf[len++] = c;
}

function hasOps() {
  return len > 0;
}

/**
 * Sends the commit. The writer is reset first, so nothing is replayed if the
 * call throws; native stores every definition before it can fail on an op, so
 * nothing needs re-sending either. `side` keeps no reference afterwards.
 */
function commit(rootTag) {
  const start = profile !== null ? now() : 0;
  const defsBuffer = defs.buffer;
  const defsLength = defsLen;
  const opsLength = len;
  defsLen = 0;
  len = 0;
  if (loomCommit === null) {
    loomCommit = global.nativeFabricUIManager.loomCommit;
    if (__DEV__) {
      checkProtocol();
    }
  }
  const devStart = __DEV__ ? now() : 0;
  try {
    loomCommit(rootTag, defsBuffer, defsLength, buf.buffer, opsLength, side);
    if (__DEV__) {
      require('./LoomDevtools').committed(opsLength, now() - devStart);
    }
  } finally {
    side.length = 0;
    if (profile !== null) {
      profile.flushMs += now() - start;
      profile.commits++;
    }
  }
}

function checkProtocol() {
  const version = global.nativeFabricUIManager.loomProtocolVersion;
  if (typeof version === 'number' && version !== PROTOCOL_VERSION) {
    console.error(
      `Loom: the JS renderer writes commit format ${PROTOCOL_VERSION} and native reads ${version}. ` +
        'Rebuild the app after updating react-native-loom.',
    );
  }
}

// Profiling: the writer's and the flush's time per commit, kept only in a profiling
// build (`global.__LOOM_PROFILE`, set by the native binding there). Off, `profile` is
// null and the exports below are the plain functions.
const profile = global.__LOOM_PROFILE === true ? {propsMs: 0, flushMs: 0, commits: 0} : null;

function now() {
  return global.performance.now();
}

function timed(write) {
  return function timedWrite(a, b, c) {
    const start = now();
    const result = write(a, b, c);
    profile.propsMs += now() - start;
    return result;
  };
}

/** The writer numbers since the last call, or null when not profiling. */
function takeProfile() {
  if (profile === null) {
    return null;
  }
  const taken = {...profile};
  profile.propsMs = profile.flushMs = profile.commits = 0;
  return taken;
}

module.exports = {
  PROTOCOL_VERSION,
  processValue,
  OP_CREATE,
  OP_CREATE_TEXT,
  OP_TEXT,
  OP_APPEND,
  OP_INSERT,
  OP_REMOVE,
  OP_HIDE,
  OP_UNHIDE,
  OP_ADOPT,
  side,
  styleTable,
  resolveKey,
  resolveStyleKey,
  addStyleSource,
  defineKey,
  defineType,
  sideIndex,
  writeStyle,
  writeProps: profile !== null ? timed(writeProps) : writeProps,
  writeUpdate: profile !== null ? timed(writeUpdate) : writeUpdate,
  writeOp,
  writeCreate,
  writeCreateText,
  writeWord: put,
  writePropEntry,
  writePropEntries,
  writeDynamicEntries,
  defineTemplate,
  writeInstantiate,
  writeListConfig,
  writeListSplice,
  writeListFields,
  writeListTemplate,
  writeListCell,
  writeListSignal,
  writeListCommand,
  sameProps,
  hasOps,
  commit,
  takeProfile,
};
