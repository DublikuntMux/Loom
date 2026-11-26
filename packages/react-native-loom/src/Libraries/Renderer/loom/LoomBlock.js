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
const Snapshot = require('./LoomSnapshot');
const Bind = require('./LoomBind');
const {isSignalsUsed} = require('./LoomSignals');

function Slot(index) {
  this.index = index;
  this.signal = false;
  this.text = false; // a text child whose value the plugin could not type: LoomBlockRuntime `block` checks it
}

/** The host types of blocks: 'LoomBlock' (the runtime fold) and 'LoomBlock:<id>' (one per compiled tree). */
const isBlockType = type => typeof type === 'string' && type.startsWith('LoomBlock');
const isSlotValue = value => value instanceof Slot;
const slot = index => new Slot(index);
/** A text slot whose value is a signal: the raw text it makes is bound to it (a block-owned binding). */
const signalSlot = index => {
  const made = new Slot(index);
  made.signal = true;
  return made;
};
/** A text slot the compiler cannot type (a string, a number, nothing, or by mistake an element or a signal). */
const textSlot = index => {
  const made = new Slot(index);
  made.text = true;
  return made;
};
const hole = index => ({hole: index});

let mapTextProps = null;
/** The native props of a Text node from its resolved props (Text.js `loomBlockTextProps`); set by LoomBlockRuntime. */
function setTextMapper(mapper) {
  mapTextProps = mapper;
}

const OP_APPEND_TAG = 9; // OP_APPEND
const OP_INSERT_TAG = 10; // OP_INSERT
const OP_REMOVE_TAG = 11; // OP_REMOVE
const ELEMENT = 0;
const TEXT = 1;
const HOLE = 2;

/** A block description; the structure is built on first use, when the host types are registered. */
function defineBlock(spec) {
  return {spec, nodes: null, slots: null, holeNodes: null, virtual: null, rootText: Array.isArray(spec) && spec[6] === 1};
}

/** The description to build for a root Text that sits inside another Text: the same tree, its root a virtual text. */
function variantFor(desc, inText) {
  if (!inText || desc.rootText !== true) {
    return desc;
  }
  if (desc.virtual === null) {
    desc.virtual = defineBlock(desc.spec);
    desc.virtual.isVirtual = true;
  }
  return desc.virtual;
}

const VIRTUAL_STRIPPED = {accessible: true, allowFontScaling: true, ellipsizeMode: true};

/** The native props of a Text node: mapped once when it has no dynamic prop (build), else on every resolve. */
function textNodeProps(node, props) {
  const mapped = mapTextProps(props);
  if (node.virtual) {
    for (const key in VIRTUAL_STRIPPED) {
      delete mapped[key];
    }
  }
  return mapped;
}

function build(desc) {
  const nodes = [];
  const slots = [];
  const holeNodes = [];
  const target = (slotIndex, entry) => {
    (slots[slotIndex] || (slots[slotIndex] = [])).push(entry);
  };
  const add = (child, parent, position, inText) => {
    const index = nodes.length;
    if (typeof child === 'string' || child instanceof Slot) {
      const node = {kind: TEXT, index, text: typeof child === 'string' ? child : null, textSlot: child instanceof Slot ? child.index : -1, signal: child instanceof Slot && child.signal, children: null};
      nodes.push(node);
      if (node.textSlot >= 0) {
        target(node.textSlot, {node: index, text: true, signal: node.signal});
      }
      return node;
    }
    if (!Array.isArray(child)) {
      const node = {kind: HOLE, index, hole: child.hole, children: null, parent, position};
      nodes.push(node);
      holeNodes[child.hole] = node;
      return node;
    }
    const props = child[1];
    const isText = child[6] === 1;
    const virtual = isText && (inText || (parent === null && desc.isVirtual === true));
    const node = {kind: ELEMENT, index, type: getType(virtual ? 'RCTVirtualText' : child[0]), hostType: child[4], isText, virtual, staticProps: {}, dynamic: [], children: [], needsHandle: child[3] === true, bound: child[5] === true, parentIndex: parent === null ? -1 : parent.index, refSlot: -1};
    nodes.push(node);
    for (const key in props) {
      const value = props[key];
      if (value instanceof Slot) {
        node.dynamic.push(key, value.index);
        target(value.index, {node: index, text: false, ref: key === 'ref'});
        if (key === 'ref') {
          node.refSlot = value.index;
        }
      } else {
        node.staticProps[key] = value;
      }
    }
    if (isText && node.dynamic.length === 0) {
      node.staticProps = textNodeProps(node, node.staticProps); // fully static: mapped once
    }
    const children = child[2] || [];
    for (let i = 0; i < children.length; i++) {
      node.children.push(add(children[i], node, i, isText));
    }
    return node;
  };
  add(desc.spec, null, 0, false);
  desc.nodes = nodes;
  desc.slots = slots;
  desc.holeNodes = holeNodes;
}

/**
 * An inner node of a block: its instance handle and its host instance in one object, shaped like a host-component
 * fiber for the code that reads handles (`tag`, `stateNode`, `return`). Everything derivable from the block is
 * read through the prototype, so a node costs one allocation with seven fields.
 */
function BlockNode(block, index, parent, tag) {
  this.block = block;
  this.index = index;
  this.nativeTag = tag;
  this.return = parent;
  this.propCount = 0;
  this.publicInstance = null;
  this._node = null;
}
BlockNode.prototype = Object.create(Instance.prototype);
Object.defineProperties(BlockNode.prototype, {
  tag: {value: 5},
  placed: {value: true},
  hidden: {value: false},
  children: {value: null},
  stateNode: {get() { return this; }},
  internalInstanceHandle: {get() { return this; }},
  type: {get() { return this.block.block.nodes[this.index].type; }},
  container: {get() { return this.block.container; }},
  // The committed props: the block's slot values are updated in the commit.
  // A bound prop writes the props it resolved (LoomBind.js `writeBound`), which are the committed ones.
  currentProps: {
    get() { return this.block.props[this.index]; },
    set(value) { this.block.props[this.index] = value; },
  },
});

let publicInstanceOf = null;
/** The host config's `getPublicInstance`, set by it (this module cannot import it). */
function setPublicInstanceGetter(getter) {
  publicInstanceOf = getter;
}

/** Calls a ref (callback or object) with the instance's public instance; remembers how to detach it again. */
function attachRef(block, index, instance, ref) {
  if (ref == null) {
    return;
  }
  const value = publicInstanceOf(instance);
  let cleanup = null;
  if (typeof ref === 'function') {
    const result = ref(value);
    cleanup = typeof result === 'function' ? result : null;
  } else {
    ref.current = value;
  }
  (block.refs || (block.refs = {}))[index] = {ref, cleanup};
}

function detachRef(block, index) {
  const entry = block.refs !== undefined && block.refs !== null ? block.refs[index] : undefined;
  if (entry === undefined) {
    return;
  }
  block.refs[index] = undefined;
  if (entry.cleanup !== null) {
    entry.cleanup();
  } else if (typeof entry.ref === 'function') {
    entry.ref(null);
  } else {
    entry.ref.current = null;
  }
}

/** The block is deleted: its inner refs are detached, as React detaches the refs of deleted host components. */
function detachBlock(block) {
  if (block.refs) {
    for (const index in block.refs) {
      detachRef(block, Number(index));
    }
  }
  // The block owns the bindings of its inner nodes (the signal props and signal texts inside it).
  const instances = block.instances;
  if (instances !== undefined) {
    for (let i = 0; i < instances.length; i++) {
      if (instances[i] !== undefined) {
        Bind.disposeBindings(instances[i]);
      }
    }
  }
  const texts = block.texts;
  if (texts !== null && texts !== undefined) {
    for (let i = 0; i < texts.length; i++) {
      if (texts[i] !== undefined) {
        Bind.disposeBindings(texts[i]);
      }
    }
  }
}

function resolveNodeProps(node, values) {
  const props = {...node.staticProps};
  const dynamic = node.dynamic;
  if (dynamic.length === 0) {
    return props;
  }
  for (let i = 0; i < dynamic.length; i += 2) {
    props[dynamic[i]] = values[dynamic[i + 1]];
  }
  return node.isText ? textNodeProps(node, props) : props;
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
  instance.props = []; // the committed props of every element node, by index: what the next update compares against
  instance.pseudo = null;
  instance.instances = []; // inner nodes that have an instance handle (events, refs): the Instance of each
  instance.refs = null;
  instance.texts = null; // the raw text instances that carry a signal binding, by node index
  return instance;
}

/** The text a TEXT node starts with; a signal text node makes its raw text instance (carrying the binding) here. */
function startText(block, node) {
  if (node.textSlot < 0) {
    return node.text;
  }
  const value = block.values[node.textSlot];
  if (!node.signal) {
    return value;
  }
  const instance = Bind.createBlockText(block.nativeTag + 2 * node.index, value, block.container);
  (block.texts || (block.texts = []))[node.index] = instance;
  return instance.text;
}

/** The text node is in the commit: a native signal can now address it. */
function textPlaced(block, node) {
  if (node.signal) {
    const instance = block.texts[node.index];
    instance.placed = true;
    Bind.placedSignalText(instance);
  }
}

function placeNode(block, index, placeHole, parentTag) {
  const node = block.block.nodes[index];
  const tag = block.nativeTag + 2 * index;
  if (node.kind === TEXT) {
    const text = startText(block, node);
    writeCreateText(tag, sideIndex(text), parentTag);
    if (Snapshot.isCapturing()) {
      Snapshot.record({nativeTag: tag, type: undefined, text});
    }
    textPlaced(block, node);
    return;
  }
  const children = node.children;
  // A text node whose only child is its text carries it in its own CREATE (the text node, the next one in
  // preorder, has the tag + 2 that native gives an inline raw text).
  const inline = children.length === 1 && children[0].kind === TEXT && node.type.name !== 'RCTView';
  let props = resolveNodeProps(node, block.values);
  // Every element node gets an instance handle shaped like the parts of a fiber the event and public-instance
  // code reads: the Instance as `stateNode`, the parent node's handle (or the block's own fiber) as `return`.
  // Native reports an event only for a node that has a handle, and a touch lands on the innermost node, so a
  // handler on an ancestor is reached only if every node below it has one too.
  let handle = index === 0 ? block.internalInstanceHandle : null;
  let instance = index === 0 ? block : null;
  if (index > 0) {
    const parentInstance = node.parentIndex === 0 ? block : block.instances[node.parentIndex];
    instance = new BlockNode(block, index, parentInstance.internalInstanceHandle, tag);
    block.instances[index] = instance;
    handle = instance;
  }
  if (node.bound && isSignalsUsed() === true) {
    // The signal props of this node: the block owns their bindings, on this node's instance.
    props = Bind.resolveProps(instance, props);
  }
  block.props[index] = props;
  if (index === 0) {
    block.currentProps = props; // the root's handlers are read from here
  }
  const inlineText = inline ? startText(block, children[0]) : undefined;
  writeCreate(tag, node.type.id, sideIndex(handle), parentTag, inline ? sideIndex(inlineText) : -1);
  block.propCounts[index] = writeProps(node.type, props);
  if (Snapshot.isCapturing()) {
    // Capture records what an unfolded render would have: the same host type, native type and props, and the
    // inline text as a node of its own, so a replay of this screen hydrates an unfolded render with the same hits.
    Snapshot.record({nativeTag: tag, type: node.type, hostType: node.hostType, currentProps: props});
    if (inline) {
      Snapshot.record({nativeTag: tag + 2, type: undefined, text: inlineText});
    }
  }
  if (inline) {
    textPlaced(block, children[0]);
  }
  if (instance !== null) {
    instance.propCount = block.propCounts[index];
    if (node.refSlot >= 0) {
      attachRef(block, index, instance, block.values[node.refSlot]);
    }
  }
  for (let i = inline ? 1 : 0; i < children.length; i++) {
    const child = children[i];
    if (child.kind === HOLE) {
      // A hole is a LoomSlot instance: the host children of one component, which may be none, one or
      // several, and may change later. Its children link themselves to this node in their CREATEs.
      const slot = block.holes[child.hole];
      if (slot !== undefined) {
        slot.owner = block;
        slot.hole = child;
        slot.parentTag = tag;
        slot.placed = true;
        for (let k = 0; k < slot.children.length; k++) {
          const hosted = slot.children[k];
          if (hosted.placed) {
            writeOp(OP_APPEND_TAG, tag, hosted.nativeTag);
          } else {
            placeHole(hosted, tag);
          }
        }
      }
    } else {
      placeNode(block, child.index, placeHole, tag);
    }
  }
}

/** The host instance of a `LoomSlot`: no native node of its own, only the place in the block where its children go. */
function createSlotInstance(fiber) {
  return {isSlot: true, internalInstanceHandle: fiber === undefined ? null : fiber, holeIndex: undefined, children: [], owner: null, hole: null, parentTag: 0, placed: false};
}

/** The tag of the first native node after a slot in its parent (a later static node, or a later slot's first child); 0 for the end. */
function beforeTagOf(slot) {
  const node = slot.hole.parent;
  const kids = node.children;
  for (let i = slot.hole.position + 1; i < kids.length; i++) {
    const kid = kids[i];
    if (kid.kind === HOLE) {
      const later = slot.owner.holes[kid.hole];
      if (later !== undefined && later.children.length > 0) {
        return later.children[0].nativeTag;
      }
    } else {
      return slot.owner.nativeTag + 2 * kid.index;
    }
  }
  return 0;
}

/** A host child appears in a placed slot: it goes before whatever follows the slot in the block. */
function slotAppend(slot, child, placeChild) {
  slot.children.push(child);
  if (!slot.placed) {
    return; // placed with the block
  }
  const before = beforeTagOf(slot);
  if (before === 0) {
    if (child.placed) {
      writeOp(OP_APPEND_TAG, slot.parentTag, child.nativeTag);
    } else {
      placeChild(child, slot.parentTag);
    }
  } else {
    if (!child.placed) {
      placeChild(child, 0);
    }
    writeOp(OP_INSERT_TAG, slot.parentTag, child.nativeTag, before);
  }
}

function slotInsert(slot, child, beforeChild, placeChild) {
  const index = slot.children.indexOf(beforeChild);
  slot.children.splice(index < 0 ? slot.children.length : index, 0, child);
  if (!slot.placed) {
    return;
  }
  if (!child.placed) {
    placeChild(child, 0);
  }
  writeOp(OP_INSERT_TAG, slot.parentTag, child.nativeTag, beforeChild.nativeTag);
}

function slotRemove(slot, child) {
  const index = slot.children.indexOf(child);
  if (index >= 0) {
    slot.children.splice(index, 1);
  }
  if (slot.placed) {
    writeOp(OP_REMOVE_TAG, slot.parentTag, child.nativeTag);
  }
}

/**
 * Puts a hole's slot into its place in a block that is already on screen: the slot learns its parent node, and the
 * host children it already holds are written there, before whatever follows the hole.
 */
function attachHole(block, slot, index, placeChild) {
  const hole = block.block.holeNodes[index];
  if (hole === undefined) {
    // More holes than the block describes: the shape is part of the element's key, so this cannot come from the
    // fold. Nothing is written and nothing throws; the slot's children stay off screen.
    if (__DEV__) {
      console.error('LoomBlock: a block has more holes (' + (index + 1) + ') than its description. The extra hole is not shown.');
    }
    slot.owner = null;
    slot.placed = false;
    return;
  }
  const held = slot.children;
  slot.children = [];
  slot.owner = block;
  slot.hole = hole;
  slot.parentTag = block.nativeTag + 2 * hole.parent.index;
  slot.placed = true;
  for (let i = 0; i < held.length; i++) {
    slotAppend(slot, held[i], placeChild);
  }
}

/** Takes a hole's children off screen; the slot keeps them (they are re-placed when it attaches again). */
function detachHole(slot) {
  if (slot.placed) {
    for (let i = 0; i < slot.children.length; i++) {
      writeOp(OP_REMOVE_TAG, slot.parentTag, slot.children[i].nativeTag);
    }
  }
  slot.placed = false;
  slot.owner = null;
}

/**
 * The index of the hole a host child of the block belongs to: the `index` of the block's own React child above it.
 * The holes are the block's direct children, a fixed list, so an index never shifts.
 */
function holeIndexOf(block, child) {
  let fiber = child.internalInstanceHandle;
  while (fiber !== null && fiber !== undefined) {
    const parent = fiber.return;
    if (parent !== null && parent !== undefined && isBlockType(parent.type)) {
      return fiber.index;
    }
    fiber = parent;
  }
  return -1;
}

/** The slot of hole `index`, made when React first puts a host child in it; placed at once if the block is on screen. */
function holeSlotAt(block, index, placeChild) {
  let slot = block.holes[index];
  if (slot === undefined) {
    slot = createSlotInstance();
    slot.holeIndex = index;
    block.holes[index] = slot;
    if (block.placed) {
      attachHole(block, slot, index, placeChild);
    }
  }
  return slot;
}

/** React mounted a host child (or a `LoomTextSlot`, which is a hole of its own) directly in a block. */
function blockAppendHole(block, child, placeChild) {
  const index = holeIndexOf(block, child);
  if (index < 0) {
    return; // not a hole of this block: nothing to place
  }
  if (child.isSlot === true) {
    child.holeIndex = index;
    block.holes[index] = child;
    if (block.placed) {
      attachHole(block, child, index, placeChild);
    }
    return;
  }
  const slot = holeSlotAt(block, index, placeChild);
  child.holeSlot = slot;
  slotAppend(slot, child, placeChild);
}

/** A host child mounted before another one of the block. */
function blockInsertHole(block, child, before, placeChild) {
  if (child.isSlot === true) {
    blockAppendHole(block, child, placeChild);
    return;
  }
  const index = holeIndexOf(block, child);
  if (index < 0) {
    return;
  }
  const slot = holeSlotAt(block, index, placeChild);
  child.holeSlot = slot;
  if (before.holeSlot === slot) {
    slotInsert(slot, child, before, placeChild);
  } else {
    slotAppend(slot, child, placeChild); // `before` is in a later hole: this one goes at the end of its own
  }
}

/** A host child of the block unmounted: it leaves its hole (a `LoomTextSlot` leaves with all it holds). */
function blockRemoveHole(block, child) {
  if (child.isSlot === true) {
    if (child.holeIndex !== undefined && block.holes[child.holeIndex] === child) {
      detachHole(child);
      block.holes[child.holeIndex] = undefined;
    }
    return;
  }
  const slot = child.holeSlot;
  if (slot !== undefined) {
    slotRemove(slot, child);
    child.holeSlot = undefined;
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
      if (target.signal) {
        // A different signal for this text: the binding moves to it and the text is written once.
        Bind.repointSignalText(block.texts[target.node], newValues[s]);
      } else if (target.text) {
        writeOp(OP_TEXT, block.nativeTag + 2 * target.node, sideIndex(newValues[s]));
        if (Snapshot.isCapturing()) {
          Snapshot.refresh({nativeTag: block.nativeTag + 2 * target.node, type: undefined, text: newValues[s]});
        }
      } else {
        if (target.ref) {
          // A new ref: the old one is detached, the new one attached (as React does on an update).
          const owner = target.node === 0 ? block : block.instances[target.node];
          detachRef(block, target.node);
          attachRef(block, target.node, owner, newValues[s]);
        }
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
      const owner = index === 0 ? block : block.instances[index];
      let pseudo = owner !== undefined && owner !== null ? owner : block.pseudo[index];
      if (pseudo === undefined) {
        pseudo = block.pseudo[index] = {nativeTag: block.nativeTag + 2 * index, type: node.type, propCount: block.propCounts[index]};
      }
      const before = index === 0 ? block.currentProps : block.props[index];
      let after = resolveNodeProps(node, newValues);
      if (node.bound && isSignalsUsed() === true) {
        // Bindings whose signal is unchanged stay; a different signal is re-pointed; a dropped one is disposed.
        after = Bind.resolveProps(owner, after);
      }
      block.props[index] = after;
      if (index === 0) {
        block.currentProps = after; // the handlers listeners read are the committed ones
      }
      if (!sameProps(before, after, pseudo.propCount)) {
        writeUpdate(pseudo, before, after);
        if (Snapshot.isCapturing()) {
          Snapshot.refresh({nativeTag: block.nativeTag + 2 * index, type: node.type, hostType: node.hostType, currentProps: after});
        }
      }
    }
  }
}

module.exports = {isBlockType, isSlotValue, textSlot, setTextMapper, variantFor, setPublicInstanceGetter, detachBlock, defineBlock, slot, signalSlot, hole, createBlockInstance, placeBlock, updateBlock, createSlotInstance, slotAppend, slotInsert, slotRemove, blockAppendHole, blockInsertHole, blockRemoveHole};
