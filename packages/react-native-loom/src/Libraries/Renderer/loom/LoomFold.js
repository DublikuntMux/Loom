/**
 * The runtime fold. With the Loom JS renderer, `View` and `Text` elements are created as host elements by
 * LoomJsxRuntime; here a host element whose children are host elements, strings and components (holes) is
 * turned into ONE 'LoomBlock' element instead: React reconciles a single fiber, and the block runtime
 * (LoomBlock.js) writes the inner nodes into the commit buffer and, on update, only the slots that changed.
 *
 * A node is `{sig, id, type, keys, kids}`; a shape (the whole tree) is identified by its signature string, so
 * a shape is analysed once and its descriptor built once. EVERY prop value is a slot, compared with `!==` on
 * update; the block element's `v` holds them in preorder (a node's props, then its kids, a text kid's string
 * in place). A node with a handler or a ref (and each of its ancestors in the block) gets an instance handle, a
 * pseudo-fiber, when it is created (LoomBlock.js). Refused, so that the element stays an ordinary fiber: array or
 * fragment children, a string child of a View. Holes are the
 * children that are not folded; they stay React children of the block, in preorder, as normal fibers.
 */
'use strict';

const {defineBlock, slot, signalSlot, hole} = require('./LoomBlock');
const {isSignal, isSignalsUsed} = require('./LoomSignals');

// Development only (LoomDevtools.js); production bundles drop the require.
const Devtools = __DEV__ ? require('./LoomDevtools') : null;

/** Development only: remembers why an element was not folded, then returns null like `analyze` does. */
function refuse(reason, hostType) {
  if (__DEV__) {
    Devtools.foldRefused(reason, hostType);
  }
  return null;
}

const TEXT_KID = {kind: 'text'};
const HOLE_KID = {kind: 'hole'};
const SIGNAL_KID = {kind: 'signal'};
const VIRTUAL_STRIPPED = {accessible: true, allowFontScaling: true, ellipsizeMode: true};

const nodes = new Map();
let nextId = 1;
let NativeView = null;
let real = null;

function init(nativeView, jsx) {
  NativeView = nativeView;
  real = jsx;
}

/**
 * Whether a prop value is a signal or holds one (a style layer, a nested style value such as a transform). A
 * signal prop is bound to its node by the block that owns it (LoomBlock.js, LoomBind.js).
 */
function holdsSignal(value, depth) {
  if (value === null || typeof value !== 'object') {
    return false;
  }
  if (isSignal(value)) {
    return true;
  }
  if (depth === 0) {
    return false;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (holdsSignal(value[i], depth - 1)) {
        return true;
      }
    }
    return false;
  }
  for (const key in value) {
    if (holdsSignal(value[key], depth - 1)) {
      return true;
    }
  }
  return false;
}

function isElement(value) {
  return value !== null && typeof value === 'object' && value.$$typeof !== undefined;
}

/**
 * Host elements and fragments whose `children` is one dynamic array (`<View>{items.map(...)}</View>`, made by `jsx`):
 * the array is a single child, a hole, and not a list of children. The other kind, the fixed list `jsxs` makes, is the
 * common one and is not recorded.
 */
const dynamicLists = new WeakSet();

/** LoomJsxRuntime: a Fragment made by `jsx` with an array child. */
function noteDynamicList(element) {
  dynamicLists.add(element);
}

/** The plain element for a host element that does not fold, made by the app's own call. */
function plainElement(create, hostType, props, key, list) {
  const element = create(hostType, props, key);
  if (!list && Array.isArray(props.children)) {
    dynamicLists.add(element);
  }
  return element;
}

/** A child the block cannot own: an ordinary React child of the block, in the slot (the hole) its place describes. */
function addHole(st, child) {
  st.kids.push(HOLE_KID);
  st.kidsSig += st.kidsSig === '' ? 'H' : ',H';
  // A hole inside a Text carries the text host context for what it holds (a component, an array of strings).
  // Only a hole inside a Text needs a fiber of its own, for the text host context its children are created in.
  (st.holes || (st.holes = [])).push(st.isText ? real.jsx('LoomTextSlot', {children: child}) : child);
}

/** Adds one child to the analysis; false when the element cannot be a block (a string directly in a View). */
function addChild(st, child) {
  if (child == null || typeof child === 'boolean') {
    return true;
  }
  if (typeof child === 'string' || typeof child === 'number') {
    if (!st.isText) {
      refuse('a string child of a View', st.hostType);
      return false;
    }
    st.kids.push(TEXT_KID);
    st.kidsSig += st.kidsSig === '' ? 'T' : ',T';
    st.vals.push('' + child);
    return true;
  }
  if (Array.isArray(child) || !isElement(child)) {
    addHole(st, child); // one keyed fragment of whatever the array holds
    return true;
  }
  const type = child.type;
  if (type === 'LoomBlock') {
    const inner = child.props.node;
    st.kids.push(inner);
    st.kidsSig += st.kidsSig === '' ? inner.id : ',' + inner.id;
    const innerValues = child.props.v;
    for (let j = 0; j < innerValues.length; j++) {
      st.vals.push(innerValues[j]);
    }
    if (child.props.holes !== undefined) {
      st.holes = st.holes === null ? child.props.holes.slice() : st.holes.concat(child.props.holes);
    }
    st.folded++;
    return true;
  }
  if (type === NativeView || type === 'LoomText') {
    const leaf = analyze(type, child.props, !dynamicLists.has(child));
    if (leaf === null) {
      addHole(st, child); // refused for its own reason (reported there): it stays an ordinary host element
      return true;
    }
    st.kids.push(leaf.node);
    st.kidsSig += st.kidsSig === '' ? leaf.node.id : ',' + leaf.node.id;
    for (let j = 0; j < leaf.vals.length; j++) {
      st.vals.push(leaf.vals[j]);
    }
    if (leaf.holes !== null) {
      st.holes = st.holes === null ? leaf.holes : st.holes.concat(leaf.holes);
    }
    st.folded += 1 + leaf.folded;
    return true;
  }
  if (type === 'LoomSignalText' && st.isText && isSignal(child.props.signal)) {
    // A signal text child: the block owns the binding of its raw text (LoomBlock.js).
    st.kids.push(SIGNAL_KID);
    st.kidsSig += st.kidsSig === '' ? 'S' : ',S';
    st.vals.push(child.props.signal);
    return true;
  }
  if (type === real.Fragment && child.key === null) {
    const inside = child.props.children;
    if (!Array.isArray(inside) || !dynamicLists.has(child)) {
      return addChildren(st, inside, true); // a static fragment is flattened into the block
    }
  }
  addHole(st, child); // a component, a keyed or dynamic fragment, a portal, lazy...: React reconciles it
  return true;
}

/** Adds the children of an element: `list` says whether an array is a fixed list (`jsxs`) or one dynamic child. */
function addChildren(st, children, list) {
  if (Array.isArray(children) && list) {
    for (let i = 0; i < children.length; i++) {
      if (!addChild(st, children[i])) {
        return false;
      }
    }
    return true;
  }
  return addChild(st, children);
}

/**
 * The analysis of one host element: `{node, vals, holes, folded}`, or null when it cannot be part of a block (a
 * string directly in a View). `folded` counts the elements absorbed below it. `list` is whether an array of children
 * is the fixed list `jsxs` makes; any other array is one dynamic child, a hole.
 */
function analyze(hostType, props, list) {
  const isText = hostType === 'LoomText';
  const keys = [];
  const vals = [];
  let keysSig = '';
  let handled = false; // a function prop (an event handler) or a ref: the node needs an instance handle
  let bound = false; // a signal prop: the block owns the binding (LoomBind.js), on this node
  const signals = isSignalsUsed() === true;
  for (const key in props) {
    if (key === 'children') {
      continue;
    }
    const value = props[key];
    let mark = '';
    if (signals && holdsSignal(value, key === 'style' ? 4 : 1)) {
      bound = true;
      mark = '$';
    }
    if (key === 'ref') {
      if (value === undefined) {
        continue;
      }
      handled = true;
    } else if (typeof value === 'function') {
      handled = true;
    }
    keys.push(key);
    keysSig += (keysSig === '' ? key : ',' + key) + mark;
    vals.push(value);
  }
  const st = {hostType, isText, kids: [], kidsSig: '', vals, holes: null, folded: 0};
  if (!addChildren(st, props.children, list === true)) {
    return null;
  }
  const kids = st.kids;
  const sig = (isText ? 'T' : 'V') + (handled ? '!(' : '(') + keysSig + ')[' + st.kidsSig + ']';
  let node = nodes.get(sig);
  if (node === undefined) {
    let needsHandle = handled;
    for (let i = 0; i < kids.length; i++) {
      needsHandle = needsHandle || kids[i].needsHandle === true;
    }
    node = {sig, id: nextId++, type: hostType, isText, keys, kids, handled, bound, needsHandle, descs: [null, null]};
    nodes.set(sig, node);
  }
  return {node, vals, holes: st.holes, folded: st.folded};
}

/** Whether `children` holds something that can fold: a host element or a block, or a fragment that may hold one. */
function hasHostChild(children, list) {
  if (children === null || typeof children !== 'object') {
    return false;
  }
  if (Array.isArray(children)) {
    if (!list) {
      return false; // one dynamic child: a hole
    }
    for (let i = 0; i < children.length; i++) {
      if (isFoldable(children[i])) {
        return true;
      }
    }
    return false;
  }
  return isFoldable(children);
}

function isFoldable(child) {
  if (child === null || typeof child !== 'object') {
    return false;
  }
  const type = child.type;
  return type === NativeView || type === 'LoomText' || type === 'LoomBlock' || (type === real.Fragment && child.key === null);
}

/**
 * The element to return for a host element: one block when the element has folded children, otherwise the
 * plain host element (a single node gains nothing from being a block). `create` is the call the app made.
 */
function fold(real, hostType, props, key, create) {
  // A plain element is made by the call the app made: `jsxs` marks its static children as validated.
  const plain = create === undefined ? real.jsx : create;
  const list = create === real.jsxs;
  // An element with no host child has nothing to fold into: its parent reads its props when (and if) it folds it, so
  // analysing it here as well would do the same work twice for every leaf.
  if (!hasHostChild(props.children, list)) {
    return plainElement(plain, hostType, props, key, list);
  }
  const result = analyze(hostType, props, list);
  if (result === null || result.folded === 0) {
    return plainElement(plain, hostType, props, key, list);
  }
  const shape = result.node.id;
  if (__DEV__) {
    Devtools.foldShape(shape, result.folded, result.holes === null ? 0 : result.holes.length);
  }
  const blockProps = {node: result.node, v: result.vals};
  if (result.holes !== null) {
    blockProps.holes = result.holes;
    blockProps.children = result.holes;
  }
  // The holes are a fixed list built here, in the order of the element's children: a static list (`jsxs`), so
  // React's development build does not ask it for keys.
  return (result.holes !== null ? real.jsxs : real.jsx)('LoomBlock', blockProps, key == null ? shape : key + '#' + shape);
}

/** The block descriptor of a node tree. A root text node is virtual when the block sits inside a text. */
function descFor(node, rootInText) {
  const index = rootInText ? 1 : 0;
  let desc = node.descs[index];
  if (desc === null) {
    let slots = 0;
    let holes = 0;
    const specOf = (n, inText) => {
      const virtual = n.isText && inText;
      const name = n.isText ? (virtual ? 'RCTVirtualText' : 'RCTText') : 'RCTView';
      const props = {};
      for (let i = 0; i < n.keys.length; i++) {
        const used = slot(slots++);
        if (!(virtual && VIRTUAL_STRIPPED[n.keys[i]] === true)) {
          props[n.keys[i]] = used;
        }
      }
      const children = [];
      for (let i = 0; i < n.kids.length; i++) {
        const kid = n.kids[i];
        if (kid === TEXT_KID) {
          children.push(slot(slots++));
        } else if (kid === SIGNAL_KID) {
          children.push(signalSlot(slots++));
        } else if (kid === HOLE_KID) {
          children.push(hole(holes++));
        } else {
          children.push(specOf(kid, n.isText));
        }
      }
      return [name, props, children, n.needsHandle, n.type, n.bound];
    };
    desc = node.descs[index] = defineBlock(specOf(node, rootInText));
  }
  return desc;
}

module.exports = {init, fold, descFor, noteDynamicList};
