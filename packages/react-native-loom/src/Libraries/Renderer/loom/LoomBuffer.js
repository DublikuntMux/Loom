/**
 * The commit buffer and its writer: opcodes, definitions, string interning,
 * props blocks and style sections. Plain functions over module state, so a
 * template component can write the same entries (see the plan, "Extension
 * points").
 *
 * Layout of what `takeCommit()` returns: definitions (keys, types, strings),
 * then style definitions, then the ops. Definitions are appended as they are
 * first needed, which can happen mid-op, so they live in their own regions and
 * are joined in front of the ops once, when the commit is taken.
 */
'use strict';

const {deepDiffer, processColor} = require('./LoomRNContract');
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

// Entry kinds, in the low 3 bits of an entry's first slot.
const K_NUMBER = 0;
const K_TRUE = 1;
const K_FALSE = 2;
const K_RESET = 3;
const K_STRING = 4;
const K_SIDE = 5;
const K_STYLE_REF = 6;

const MAX_INTERNED_STRINGS = 4096;
const MAX_INTERNED_LENGTH = 32;
const MAX_COLOR_CACHE = 512;

let buf = new Float64Array(4096);
let len = 0;
let defs = new Float64Array(256);
let defsLen = 0;
let sdefs = new Float64Array(256);
let sdefsLen = 0;

/** Values that aren't numbers: text, fibers, objects, arrays, long strings. */
const side = [];

// Definition tables. Append-only; native remembers them for the runtime's life.
const keyIds = new Map();
const keyNames = [null];
const typeNames = [null];
const stringIds = new Map();
const stringList = [null];
const styleDefined = new Uint8Array(4097);

// Attributes of the style object, shared by every type: name -> key ID.
const styleTable = {attrs: Object.create(null), process: Object.create(null)};

const colorCache = new Map();
const deepDifferOptions = {unsafelyIgnoreFunctions: true};

function put(value) {
  if (len === buf.length) {
    const grown = new Float64Array(len * 2);
    grown.set(buf);
    buf = grown;
  }
  buf[len++] = value;
}

function putDef(a, b, c) {
  if (defsLen + 3 > defs.length) {
    const grown = new Float64Array(defs.length * 2);
    grown.set(defs);
    defs = grown;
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
    id = keyNames.length;
    keyNames.push(name);
    keyIds.set(name, id);
    putDef(OP_DEFINE_KEY, id, sideIndex(name));
  }
  return id;
}

function defineType(name) {
  const id = typeNames.length;
  typeNames.push(name);
  putDef(OP_DEFINE_TYPE, id, sideIndex(name));
  return id;
}

/** The string's ID, or -1 when the table is full. */
function internString(string) {
  let id = stringIds.get(string);
  if (id === undefined) {
    if (stringList.length > MAX_INTERNED_STRINGS) {
      return -1;
    }
    id = stringList.length;
    stringList.push(string);
    stringIds.set(string, id);
    putDef(OP_DEFINE_STRING, id, sideIndex(string));
  }
  return id;
}

function processValue(process, value) {
  if (process !== processColor || typeof value !== 'string') {
    return process(value);
  }
  let processed = colorCache.get(value);
  if (processed === undefined) {
    if (colorCache.size >= MAX_COLOR_CACHE) {
      colorCache.clear();
    }
    processed = process(value);
    colorCache.set(value, processed);
  }
  return processed;
}

/** One entry: two slots, `keyId * 8 + kind` and the value. */
function writeEntry(keyId, value) {
  const base = keyId * 8;
  switch (typeof value) {
    case 'number':
      put(base + K_NUMBER);
      put(value);
      return;
    case 'boolean':
      put(base + (value ? K_TRUE : K_FALSE));
      put(0);
      return;
    case 'string': {
      const id = value.length <= MAX_INTERNED_LENGTH ? internString(value) : -1;
      if (id < 0) {
        put(base + K_SIDE);
        put(sideIndex(value));
      } else {
        put(base + K_STRING);
        put(id);
      }
      return;
    }
    case 'function':
      put(base + K_TRUE);
      put(0);
      return;
    case 'undefined':
      put(base + K_RESET);
      put(0);
      return;
    default:
      if (value === null) {
        put(base + K_RESET);
        put(0);
      } else {
        put(base + K_SIDE);
        put(sideIndex(value));
      }
  }
}

/** A registered style, written once into the style definitions region. */
function defineStyle(id) {
  styleDefined[id] = 1;
  const style = getRegisteredStyle(id);
  const savedBuf = buf;
  const savedLen = len;
  buf = sdefs;
  len = sdefsLen;
  put(OP_DEFINE_STYLE);
  put(id);
  const countSlot = len;
  put(0);
  const count = writeStyleEntries(style);
  buf[countSlot] = count;
  sdefs = buf;
  sdefsLen = len;
  buf = savedBuf;
  len = savedLen;
}

function writeStyleEntries(style) {
  const attrs = styleTable.attrs;
  const processes = styleTable.process;
  let count = 0;
  for (const key in style) {
    const keyId = attrs[key];
    if (keyId === undefined) {
      continue;
    }
    let value = style[key];
    const process = processes[key];
    if (process !== undefined && value != null) {
      value = processValue(process, value);
    }
    writeEntry(keyId, value);
    count++;
  }
  return count;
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
  if (id !== undefined) {
    if (styleDefined[id] === 0) {
      defineStyle(id);
    }
    put(K_STYLE_REF);
    put(id);
    return 1;
  }
  return writeStyleEntries(style);
}

/** A style section: the entry count, then the entries. */
function writeStyle(style) {
  const countSlot = len;
  put(0);
  buf[countSlot] = writeStyleLayers(style);
}

/** The props block of a `CREATE`. Returns the number of keys in `props`. */
function writeProps(type, props) {
  const attrs = type.attrs;
  const processes = type.process;
  const countSlot = len;
  put(0);
  let written = 0;
  let total = 0;
  for (const key in props) {
    total++;
    if (key === 'children' || key === 'style') {
      continue;
    }
    let value = props[key];
    if (value == null) {
      continue;
    }
    const keyId = attrs[key];
    if (keyId === undefined) {
      continue;
    }
    if (processes !== null && typeof value !== 'function') {
      const process = processes[key];
      if (process !== undefined) {
        value = processValue(process, value);
      }
    }
    writeEntry(keyId, value);
    written++;
  }
  buf[countSlot] = written;
  writeStyle(props.style);
  return total;
}

function isObject(value) {
  return value !== null && typeof value === 'object';
}

function writeChanged(type, key, keyId, oldValue, newValue) {
  if (typeof newValue === 'function') {
    if (typeof oldValue === 'function') {
      return false;
    }
  } else if (isObject(newValue)) {
    const diffs = type.diffs;
    const differ = diffs !== null ? diffs[key] : undefined;
    if (
      differ !== undefined
        ? !differ(oldValue, newValue)
        : !deepDiffer(oldValue, newValue, deepDifferOptions)
    ) {
      return false;
    }
  }
  const processes = type.process;
  if (processes !== null && newValue != null && typeof newValue !== 'function') {
    const process = processes[key];
    if (process !== undefined) {
      newValue = processValue(process, newValue);
    }
  }
  writeEntry(keyId, newValue);
  return true;
}

/** An `UPDATE` op for `instance`, or nothing if no prop and no style changed. */
function writeUpdate(instance, oldProps, newProps) {
  const type = instance.type;
  const attrs = type.attrs;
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
    if (newValue === oldValue || key === 'children' || key === 'style') {
      continue;
    }
    const keyId = attrs[key];
    if (keyId !== undefined && writeChanged(type, key, keyId, oldValue, newValue)) {
      written++;
    }
  }
  if (existing < instance.propCount) {
    for (const key in oldProps) {
      if (key === 'children' || key === 'style' || key in newProps) {
        continue;
      }
      const keyId = attrs[key];
      if (keyId !== undefined) {
        put(keyId * 8 + K_RESET);
        put(0);
        written++;
      }
    }
  }
  instance.propCount = total;
  buf[countSlot] = written;
  if (newProps.style !== oldProps.style) {
    writeStyle(newProps.style);
  } else if (written === 0) {
    len = start;
    return false;
  } else {
    put(-1);
  }
  return true;
}

function writeOp(op, a, b, c) {
  put(op);
  put(a);
  if (b !== undefined) {
    put(b);
    if (c !== undefined) {
      put(c);
    }
  }
}

/** True when ops are waiting to be sent. */
function hasOps() {
  return len > 0;
}

/**
 * Joins definitions and ops. Returns the ArrayBuffer to pass to `loomCommit`;
 * `commitLength` says how many slots are valid.
 */
let commitLength = 0;
function takeCommit() {
  const prefix = defsLen + sdefsLen;
  commitLength = prefix + len;
  if (prefix > 0) {
    if (commitLength > buf.length) {
      const grown = new Float64Array(Math.max(buf.length * 2, commitLength));
      grown.set(buf.subarray(0, len), prefix);
      buf = grown;
    } else {
      buf.copyWithin(prefix, 0, len);
    }
    buf.set(defs.subarray(0, defsLen), 0);
    buf.set(sdefs.subarray(0, sdefsLen), defsLen);
  }
  return buf.buffer;
}

function getCommitLength() {
  return commitLength;
}

/** After `loomCommit` returned: nothing from the commit stays referenced. */
function finishCommit() {
  len = 0;
  defsLen = 0;
  sdefsLen = 0;
  side.length = 0;
}

/**
 * After `loomCommit` threw: native may have missed definitions, so every
 * definition is written again with the next commit (native accepts repeats).
 */
function failCommit() {
  finishCommit();
  styleDefined.fill(0);
  for (let id = 1; id < keyNames.length; id++) {
    putDef(OP_DEFINE_KEY, id, sideIndex(keyNames[id]));
  }
  for (let id = 1; id < typeNames.length; id++) {
    putDef(OP_DEFINE_TYPE, id, sideIndex(typeNames[id]));
  }
  for (let id = 1; id < stringList.length; id++) {
    putDef(OP_DEFINE_STRING, id, sideIndex(stringList[id]));
  }
}

module.exports = {
  OP_CREATE,
  OP_CREATE_TEXT,
  OP_TEXT,
  OP_APPEND,
  OP_INSERT,
  OP_REMOVE,
  OP_HIDE,
  OP_UNHIDE,
  side,
  styleTable,
  defineKey,
  defineType,
  sideIndex,
  writeEntry,
  writeStyle,
  writeProps,
  writeUpdate,
  writeOp,
  hasOps,
  takeCommit,
  getCommitLength,
  finishCommit,
  failCommit,
};
