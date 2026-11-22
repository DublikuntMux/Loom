/**
 * The runtime fold. Under `jsElide`, `View` and `Text` elements are created as host elements by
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

const TEXT_KID = {kind: 'text'};
const HOLE_KID = {kind: 'hole'};
const VIRTUAL_STRIPPED = {accessible: true, allowFontScaling: true, ellipsizeMode: true};

const nodes = new Map();
let nextId = 1;
let NativeView = null;
let stats = null;
let real = null;
let inline = null; // hook-free component inlining (LoomJsxRuntime.js), or null
let NOT_INLINED = null;

function init(nativeView, counters, jsx, inlineComponent, notInlined) {
  NativeView = nativeView;
  real = jsx;
  stats = counters;
  inline = inlineComponent;
  NOT_INLINED = notInlined;
}

// Profiling builds: why an elided element was created as a plain host element, by its props object.
const unfolded = new WeakMap();
let lastReason = '';

/** The reason the elided host element with these props stayed a plain host element (profiling builds). */
function unfoldedReason(props) {
  const reason = unfolded.get(props);
  return reason === undefined ? 'not classified' : reason;
}

function classify(props, result) {
  if (result === null) {
    unfolded.set(props, 'refused: ' + lastReason);
    const children = props.children;
    const items = Array.isArray(children) ? children : [children];
    for (let i = 0; i < items.length; i++) {
      const child = items[i];
      if (isElement(child) && child.props !== null && typeof child.type === 'string') {
        unfolded.set(child.props, 'parent refused: ' + lastReason);
      }
    }
  } else {
    unfolded.set(props, result.holes !== null ? 'standalone: component children only' : 'standalone: leaf');
  }
}

function refuse(reason) {
  lastReason = reason;
  if (stats !== null) {
    stats.reasons['fold: ' + reason] = (stats.reasons['fold: ' + reason] || 0) + 1;
  }
  return null;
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
  let handled = false; // a function prop (an event handler) or a ref: the node needs an instance handle
  for (const key in props) {
    if (key === 'children') {
      continue;
    }
    const value = props[key];
    if (key === 'ref') {
      if (value === undefined) {
        continue;
      }
      handled = true;
    } else if (typeof value === 'function') {
      handled = true;
    }
    keys.push(key);
    vals.push(value);
  }
  const children = props.children;
  const kids = [];
  const kidSigs = [];
  let holes = null;
  let folded = 0;
  const items = Array.isArray(children) ? children : [children];
  for (let i = 0; i < items.length; i++) {
    let child = items[i];
    // A component child that uses no hooks is replaced by what it renders (which may be another component).
    while (inline !== null && isElement(child) && typeof child.type === 'function') {
      const out = inline(child.type, child.props, child.key);
      if (out === NOT_INLINED) {
        break;
      }
      child = out;
    }
    if (child == null || typeof child === 'boolean') {
      continue;
    }
    if (typeof child === 'string' || typeof child === 'number') {
      if (!isText) {
        return refuse('text child of a view');
      }
      kids.push(TEXT_KID);
      kidSigs.push('T');
      vals.push('' + child);
    } else if (Array.isArray(child)) {
      return refuse('array child');
    } else if (!isElement(child)) {
      return refuse('child that is not an element');
    } else if (child.type === 'LoomBlock') {
      const inner = child.props.node;
      kids.push(inner);
      kidSigs.push(inner.sig);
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
          return refuse('component inside a text');
        }
        kids.push(HOLE_KID);
        kidSigs.push('H');
        (holes || (holes = [])).push(real.jsx('LoomSlot', {children: child}));
      } else {
        kids.push(leaf.node);
        kidSigs.push(leaf.node.sig);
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
        return refuse('component inside a text'); // its host context would have to be a text
      }
      kids.push(HOLE_KID);
      kidSigs.push('H');
      (holes || (holes = [])).push(real.jsx('LoomSlot', {children: child}));
    }
  }
  const sig = (isText ? 'T' : 'V') + (handled ? '!(' : '(') + keys.join(',') + ')[' + kidSigs.join(',') + ']';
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

/**
 * The element to return for a host element: one block when the element has folded children, otherwise the
 * plain host element (a single node gains nothing from being a block).
 */
function fold(real, hostType, props, key) {
  const result = analyze(hostType, props);
  if (result === null || result.folded === 0) {
    if (stats !== null) {
      classify(props, result);
    }
    return real.jsx(hostType, props, key);
  }
  if (stats !== null) {
    stats.folded += result.folded;
    stats.blocks++;
  }
  const shape = result.node.id;
  const blockProps = {node: result.node, v: result.vals};
  if (result.holes !== null) {
    blockProps.holes = result.holes;
    blockProps.children = result.holes;
  }
  return real.jsx('LoomBlock', blockProps, key == null ? shape : key + '#' + shape);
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
      return [name, props, children, n.needsHandle];
    };
    desc = node.descs[index] = defineBlock(specOf(node, rootInText));
  }
  return desc;
}

module.exports = {init, fold, descFor, unfoldedReason};
