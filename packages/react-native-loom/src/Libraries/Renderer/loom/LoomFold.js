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

const {defineBlock, slot, hole} = require('./LoomBlock');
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
 * signal prop is bound to its host view (LoomBind.js), which needs that view to be a host instance of its own,
 * so an element with one is not folded: it stays an ordinary host element, a hole of the block around it.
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
 * The analysis of one host element: `{node, vals, holes, folded}`, or null when it cannot be part of a block.
 * `folded` counts the elements absorbed below it.
 */
function analyze(hostType, props) {
  const isText = hostType === 'LoomText';
  const keys = [];
  const vals = [];
  let keysSig = '';
  let handled = false; // a function prop (an event handler) or a ref: the node needs an instance handle
  const signals = isSignalsUsed() === true;
  for (const key in props) {
    if (key === 'children') {
      continue;
    }
    const value = props[key];
    if (signals && holdsSignal(value, key === 'style' ? 4 : 1)) {
      return refuse('a signal prop', hostType);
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
    keysSig += keysSig === '' ? key : ',' + key;
    vals.push(value);
  }
  const children = props.children;
  const kids = [];
  let kidsSig = '';
  let holes = null;
  let folded = 0;
  const many = Array.isArray(children);
  const count = many ? children.length : 1;
  for (let i = 0; i < count; i++) {
    const child = many ? children[i] : children;
    if (child == null || typeof child === 'boolean') {
      continue;
    }
    if (typeof child === 'string' || typeof child === 'number') {
      if (!isText) {
        return refuse('a string child of a View', hostType);
      }
      kids.push(TEXT_KID);
      kidsSig += kidsSig === '' ? 'T' : ',T';
      vals.push('' + child);
    } else if (Array.isArray(child)) {
      return refuse('array or fragment children', hostType);
    } else if (!isElement(child)) {
      return refuse('a child that is not an element', hostType);
    } else if (child.type === 'LoomBlock') {
      const inner = child.props.node;
      kids.push(inner);
      kidsSig += kidsSig === '' ? inner.id : ',' + inner.id;
      const innerValues = child.props.v;
      for (let j = 0; j < innerValues.length; j++) {
        vals.push(innerValues[j]);
      }
      if (child.props.holes !== undefined) {
        holes = holes === null ? child.props.holes.slice() : holes.concat(child.props.holes);
      }
      folded++;
    } else if (child.type === NativeView || child.type === 'LoomText') {
      const leaf = analyze(child.type, child.props);
      if (leaf === null) {
        if (isText) {
          return refuse('a Text holds a child that cannot be folded', hostType);
        }
        kids.push(HOLE_KID);
        kidsSig += kidsSig === '' ? 'H' : ',H';
        (holes || (holes = [])).push(real.jsx('LoomSlot', {children: child}));
      } else {
        kids.push(leaf.node);
        kidsSig += kidsSig === '' ? leaf.node.id : ',' + leaf.node.id;
        for (let j = 0; j < leaf.vals.length; j++) {
          vals.push(leaf.vals[j]);
        }
        if (leaf.holes !== null) {
          holes = holes === null ? leaf.holes : holes.concat(leaf.holes);
        }
        folded += 1 + leaf.folded;
      }
    } else {
      if (isText) {
        return refuse('a component inside a Text (its host context is a text)', hostType);
      }
      kids.push(HOLE_KID);
      kidsSig += kidsSig === '' ? 'H' : ',H';
      (holes || (holes = [])).push(real.jsx('LoomSlot', {children: child}));
    }
  }
  const sig = (isText ? 'T' : 'V') + (handled ? '!(' : '(') + keysSig + ')[' + kidsSig + ']';
  let node = nodes.get(sig);
  if (node === undefined) {
    let needsHandle = handled;
    for (let i = 0; i < kids.length; i++) {
      needsHandle = needsHandle || kids[i].needsHandle === true;
    }
    node = {sig, id: nextId++, type: hostType, isText, keys, kids, handled, needsHandle, descs: [null, null]};
    nodes.set(sig, node);
  }
  return {node, vals, holes, folded};
}

/** Whether `children` holds a host element or a block: the only children an element can fold. */
function hasHostChild(children) {
  if (children === null || typeof children !== 'object') {
    return false;
  }
  if (Array.isArray(children)) {
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (child !== null && typeof child === 'object' && (child.type === NativeView || child.type === 'LoomText' || child.type === 'LoomBlock')) {
        return true;
      }
    }
    return false;
  }
  return children.type === NativeView || children.type === 'LoomText' || children.type === 'LoomBlock';
}

/**
 * The element to return for a host element: one block when the element has folded children, otherwise the
 * plain host element (a single node gains nothing from being a block).
 */
function fold(real, hostType, props, key, create) {
  // A plain element is made by the call the app made: `jsxs` marks its static children as validated.
  const plain = create === undefined ? real.jsx : create;
  // An element with no host child has nothing to fold into: its parent reads its props when (and if) it folds it, so
  // analysing it here as well would do the same work twice for every leaf.
  if (!hasHostChild(props.children)) {
    return plain(hostType, props, key);
  }
  const result = analyze(hostType, props);
  if (result === null || result.folded === 0) {
    return plain(hostType, props, key);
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
        } else if (kid === HOLE_KID) {
          children.push(hole(holes++));
        } else {
          children.push(specOf(kid, n.isText));
        }
      }
      return [name, props, children, n.needsHandle, n.type];
    };
    desc = node.descs[index] = defineBlock(specOf(node, rootInText));
  }
  return desc;
}

module.exports = {init, fold, descFor};
