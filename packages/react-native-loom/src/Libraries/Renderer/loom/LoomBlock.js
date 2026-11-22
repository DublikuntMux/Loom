/**
 * Blocks (phase 0 spike): a subtree of host views, texts and raw strings reconciled as ONE host
 * fiber of type 'LoomBlock'. React sees a single instance; this layer writes the inner nodes into
 * the commit buffer on mount and only the changed slots on update. Components inside the subtree
 * stay normal fibers as holes: they are the LoomBlock element's children, in hole order.
 *
 * A block is described statically with `defineBlock`:
 *   [typeName, props, children]   an element; props values may be `slot(n)` (dynamic)
 *   string | slot(n)              a raw text child (RCTRawText)
 *   hole(k)                       the k-th React child of the block element
 * and rendered as  createElement('LoomBlock', {desc, v: [slot values]}, ...holes).
 */
'use strict';

const {OP_TEXT, sideIndex, writeProps, writeUpdate, writeOp, writeCreate, writeCreateText, sameProps} = require('./LoomBuffer');
const {allocateTags, getType, Instance} = require('./LoomTypes');

function Slot(index) {
  this.index = index;
}

const slot = index => new Slot(index);
const hole = index => ({hole: index});

const OP_APPEND_TAG = 9; // OP_APPEND
const ELEMENT = 0;
const TEXT = 1;
const HOLE = 2;

/** A block description; the structure is built on first use, when the host types are registered. */
function defineBlock(spec) {
  return {spec, nodes: null, slots: null};
}

function build(desc) {
  const nodes = [];
  const slots = [];
  const target = (slotIndex, entry) => {
    (slots[slotIndex] || (slots[slotIndex] = [])).push(entry);
  };
  const add = (child, parent) => {
    const index = nodes.length;
    if (typeof child === 'string' || child instanceof Slot) {
      const node = {kind: TEXT, index, text: typeof child === 'string' ? child : null, textSlot: child instanceof Slot ? child.index : -1, children: null};
      nodes.push(node);
      if (node.textSlot >= 0) {
        target(node.textSlot, {node: index, text: true});
      }
      return node;
    }
    if (!Array.isArray(child)) {
      const node = {kind: HOLE, index, hole: child.hole, children: null};
      nodes.push(node);
      return node;
    }
    const props = child[2] === undefined ? child[1] : child[1];
    const node = {kind: ELEMENT, index, type: getType(child[0]), staticProps: {}, dynamic: [], children: []};
    nodes.push(node);
    for (const key in props) {
      const value = props[key];
      if (value instanceof Slot) {
        node.dynamic.push(key, value.index);
        target(value.index, {node: index, text: false});
      } else {
        node.staticProps[key] = value;
      }
    }
    const children = child[2] || [];
    for (let i = 0; i < children.length; i++) {
      node.children.push(add(children[i], node));
    }
    return node;
  };
  add(desc.spec, null);
  desc.nodes = nodes;
  desc.slots = slots;
}

function resolveProps(node, values) {
  const props = {...node.staticProps};
  const dynamic = node.dynamic;
  for (let i = 0; i < dynamic.length; i += 2) {
    props[dynamic[i]] = values[dynamic[i + 1]];
  }
  return props;
}

/**
 * The host instance of a block element: an `Instance` for the root node plus the block state. `desc` is the
 * block's description and `values` its slot values (`props.v`).
 */
function createBlockInstance(desc, values, props, container, fiber) {
  if (desc.nodes === null) {
    build(desc);
  }
  const instance = new Instance(allocateTags(desc.nodes.length), desc.nodes[0].type, props, fiber, container);
  instance.block = desc;
  instance.values = values;
  instance.holes = [];
  instance.propCounts = [];
  instance.pseudo = null;
  return instance;
}

// Profiling builds: `global.__loomDumpHost` logs the type and props of every node created, in the same format
// as the host config's dump of ordinary instances (sorted keys, functions as markers, no children).
function dumpHost(typeName, props) {
  const replacer = (key, value) => {
    if (key === 'ref') {
      return undefined;
    }
    if (key === 'children') {
      // Text content stays (strings, numbers, arrays of them); elements are not walked.
      const primitive = v => typeof v === 'string' || typeof v === 'number';
      return primitive(value) ? '' + value : Array.isArray(value) && value.every(primitive) ? value.map(String) : undefined;
    }
    return typeof value === 'function'
      ? '[fn]'
      : value !== null && typeof value === 'object' && !Array.isArray(value)
        ? Object.keys(value).sort().reduce((sorted, name) => {
            sorted[name] = value[name];
            return sorted;
          }, {})
        : value;
  };
  console.log('[hostdump] ' + typeName + ' ' + JSON.stringify(props, replacer));
}

function placeNode(block, index, placeHole, parentTag) {
  const node = block.block.nodes[index];
  const tag = block.nativeTag + 2 * index;
  if (node.kind === TEXT) {
    writeCreateText(tag, sideIndex(node.textSlot >= 0 ? block.values[node.textSlot] : node.text), parentTag);
    return;
  }
  if (global.__loomDumpHost === true) {
    const dumped = resolveProps(node, block.values);
    const texts = node.children.filter(child => child.kind === TEXT).map(child => (child.textSlot >= 0 ? block.values[child.textSlot] : child.text));
    if (texts.length > 0 && texts.length === node.children.length) {
      dumped.children = texts.length === 1 ? texts[0] : texts;
    }
    dumpHost(node.type.name, dumped);
  }
  const children = node.children;
  // A text node whose only child is its text carries it in its own CREATE (the text node, the next one in
  // preorder, has the tag + 2 that native gives an inline raw text).
  const inline = children.length === 1 && children[0].kind === TEXT && node.type.name !== 'RCTView';
  writeCreate(
    tag,
    node.type.id,
    sideIndex(index === 0 ? block.internalInstanceHandle : null),
    parentTag,
    inline ? sideIndex(children[0].textSlot >= 0 ? block.values[children[0].textSlot] : children[0].text) : -1,
  );
  block.propCounts[index] = writeProps(node.type, resolveProps(node, block.values));
  for (let i = inline ? 1 : 0; i < children.length; i++) {
    const child = children[i];
    if (child.kind === HOLE) {
      const instance = block.holes[child.hole];
      if (instance !== undefined) {
        instance.holeParent = tag;
        if (instance.placed) {
          writeOp(OP_APPEND_TAG, tag, instance.nativeTag);
        } else {
          placeHole(instance, tag);
        }
      }
    } else {
      placeNode(block, child.index, placeHole, tag);
    }
  }
}

/** Writes the whole block (every inner node, and the holes' own subtrees), linked to `parentTag`. */
function placeBlock(block, placeHole, parentTag) {
  placeNode(block, 0, placeHole, parentTag);
}

/** Writes only what the changed slots touch. */
function updateBlock(block, oldProps, newProps) {
  const oldValues = block.values;
  const newValues = newProps.v;
  block.values = newValues;
  const desc = block.block;
  let changedNodes = null;
  for (let s = 0; s < newValues.length; s++) {
    if (oldValues[s] === newValues[s]) {
      continue;
    }
    const targets = desc.slots[s];
    if (targets === undefined) {
      continue;
    }
    for (let t = 0; t < targets.length; t++) {
      const target = targets[t];
      if (target.text) {
        writeOp(OP_TEXT, block.nativeTag + 2 * target.node, sideIndex(newValues[s]));
      } else {
        (changedNodes || (changedNodes = new Set())).add(target.node);
      }
    }
  }
  if (changedNodes !== null) {
    if (block.pseudo === null) {
      block.pseudo = [];
    }
    for (const index of changedNodes) {
      const node = desc.nodes[index];
      let pseudo = block.pseudo[index];
      if (pseudo === undefined) {
        pseudo = block.pseudo[index] = {nativeTag: block.nativeTag + 2 * index, type: node.type, propCount: block.propCounts[index]};
      }
      const before = resolveProps(node, oldValues);
      const after = resolveProps(node, newValues);
      if (!sameProps(before, after, pseudo.propCount)) {
        writeUpdate(pseudo, before, after);
      }
    }
  }
}

module.exports = {defineBlock, slot, hole, createBlockInstance, placeBlock, updateBlock, dumpHost};
