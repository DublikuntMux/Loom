/**
 * The runtime half of the compile-time fold (`react-native-loom/babel`, feature `fold`). The Babel plugin hoists one
 * descriptor per host tree to module scope (`define`) and replaces the JSX with `block(descriptor, ...)`: one
 * `LoomBlock` element holding a flat array of the dynamic values and the holes (components and expressions), with
 * the static props already inside the descriptor. Nothing is analysed at runtime.
 *
 * A descriptor is `[name, props, children, needsHandle, host, bound]` per node (see LoomBlock.js `defineBlock`):
 * a prop value is `s(n)` for the n-th dynamic value, a child is a node, `h(k)` for the k-th hole or a string.
 *
 * Without the Loom JS renderer, or with `jsFold` off, `block` builds the host elements the JSX would have made,
 * so the same compiled code runs under every renderer.
 */
'use strict';

const real = require('react/jsx-runtime');
const {defineBlock, slot, hole, isSlotValue} = require('./LoomBlock');
const JsxRuntime = require('./LoomJsxRuntime');
const Devtools = __DEV__ ? require('./LoomDevtools') : null;

let nextId = 1;
let View = null;
let NativeView = null;

/** The module-level descriptor of one tree; `spec` is the node array the plugin writes. */
function define(spec) {
  const desc = defineBlock(spec);
  desc.type = 'LoomBlock:' + nextId++;
  desc.ready = false;
  return desc;
}

function bindHost(node) {
  node[4] = NativeView;
  const children = node[2];
  for (let i = 0; i < children.length; i++) {
    if (Array.isArray(children[i])) {
      bindHost(children[i]);
    }
  }
}

/** The element of a hole-less or holey tree, as the JSX would have made it: `jsx` for one child, `jsxs` for a list. */
function interpret(node, values, holes, key) {
  const props = {};
  const own = node[1];
  for (const name in own) {
    props[name] = isSlotValue(own[name]) ? values[own[name].index] : own[name];
  }
  const kids = node[2];
  if (kids.length === 0) {
    return JsxRuntime.jsx(View, props, key);
  }
  const children = new Array(kids.length);
  for (let i = 0; i < kids.length; i++) {
    const kid = kids[i];
    children[i] = Array.isArray(kid) ? interpret(kid, values, holes, undefined) : holes[kid.hole];
  }
  if (children.length === 1) {
    props.children = children[0];
    return JsxRuntime.jsx(View, props, key);
  }
  props.children = children;
  return JsxRuntime.jsxs(View, props, key);
}

const none = Object.freeze([]);

/** The element for one render of a compiled tree. `holes` is null when the tree has none. */
function block(desc, key, values, holes) {
  if (!JsxRuntime.isFolding()) {
    if (View === null) {
      View = require('../../Components/View/View').default;
      NativeView = require('../../Components/View/ViewNativeComponent').default;
    }
    return interpret(desc.spec, values, holes, key);
  }
  if (!desc.ready) {
    if (NativeView === null) {
      View = require('../../Components/View/View').default;
      NativeView = require('../../Components/View/ViewNativeComponent').default;
    }
    bindHost(desc.spec);
    desc.ready = true;
    if (__DEV__) {
      Devtools.foldCompiled(desc.type);
    }
  }
  return holes === null ? real.jsx(desc.type, {desc, v: values}, key) : real.jsxs(desc.type, {desc, v: values, children: holes}, key);
}

/** Development: the plugin could not compile a tree; the runtime fold takes it (reported once, with the place). */
function fallback(reason, place) {
  if (__DEV__) {
    Devtools.foldCompileFallback(reason, place);
  }
}

module.exports = {define, block, fallback, s: slot, h: hole, none};
