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
 * so the same compiled code runs under every renderer. It does the same for good when the module's `View` or `Text`
 * is not React Native's: another Babel plugin replaced it with its own component (Unistyles links styled views
 * through its View), which must render.
 */
'use strict';

const real = require('react/jsx-runtime');
const {defineBlock, slot, signalSlot, textSlot, hole, isSlotValue, setTextMapper} = require('./LoomBlock');
const JsxRuntime = require('./LoomJsxRuntime');
const {isSignal} = require('./LoomSignals');
const Devtools = __DEV__ ? require('./LoomDevtools') : null;

let nextId = 1;
let View = null;
let Text = null;
let NativeView = null;

/**
 * The module-level descriptor of one tree; `spec` is the node array the plugin writes. Besides the block's own
 * description it records the indices of the text slots whose value the plugin could not type (`textValues`) and the
 * holes that sit inside a Text (`textHoles`: they get the text host context).
 */
function define(spec, types, place) {
  const desc = defineBlock(spec);
  desc.types = types; // `() => [View, Text]` as the module names them; undefined when nothing is checked
  desc.view = null; // the components an unfolded render uses, set at the first render
  desc.text = null;
  desc.unfold = false; // a component is not React Native's: the tree always renders unfolded
  desc.place = place; // development: file:line of the tree
  desc.type = 'LoomBlock:' + nextId++;
  desc.ready = false;
  desc.textValues = [];
  desc.textHoles = [];
  desc.hasText = false;
  scan(spec, desc, false);
  return desc;
}

function scan(node, desc, inText) {
  const isText = node[6] === 1;
  desc.hasText = desc.hasText || isText;
  const children = node[2];
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (Array.isArray(child)) {
      scan(child, desc, isText);
    } else if (isSlotValue(child)) {
      if (child.text) {
        desc.textValues.push(child.index);
      }
    } else if (isText && typeof child === 'object') {
      desc.textHoles.push(child.hole);
    }
  }
}

function load() {
  View = require('../../Components/View/View').default;
  NativeView = require('../../Components/View/ViewNativeComponent').default;
  Text = require('../../Text/Text').default;
}

function bindHost(node) {
  // The host type an unfolded render passes for the node: what its snapshot record carries.
  node[4] = node[6] === 1 ? 'LoomText' : NativeView;
  const children = node[2];
  for (let i = 0; i < children.length; i++) {
    if (Array.isArray(children[i])) {
      bindHost(children[i]);
    }
  }
}

/** Once per tree: the components the module names, and whether both are React Native's. */
function bindTypes(desc) {
  if (View === null) {
    load();
  }
  const named = desc.types === undefined ? undefined : desc.types();
  desc.view = named === undefined || named[0] === undefined ? View : named[0];
  desc.text = named === undefined || named[1] === undefined ? Text : named[1];
  desc.unfold = desc.view !== View || desc.text !== Text;
  if (__DEV__ && desc.unfold) {
    Devtools.foldCompileFallback('View or Text is replaced by another module', desc.place);
  }
}

/** The element of a hole-less or holey tree, as the JSX would have made it: `jsx` for one child, `jsxs` for a list. */
function interpret(desc, node, values, holes, key) {
  const props = {};
  const own = node[1];
  for (const name in own) {
    props[name] = isSlotValue(own[name]) ? values[own[name].index] : own[name];
  }
  const type = node[6] === 1 ? desc.text : desc.view;
  const kids = node[2];
  if (kids.length === 0) {
    return JsxRuntime.jsx(type, props, key);
  }
  const children = new Array(kids.length);
  for (let i = 0; i < kids.length; i++) {
    const kid = kids[i];
    children[i] = Array.isArray(kid) ? interpret(desc, kid, values, holes, undefined) : typeof kid === 'string' ? kid : isSlotValue(kid) ? values[kid.index] : holes[kid.hole];
  }
  if (children.length === 1) {
    props.children = children[0];
    return JsxRuntime.jsx(type, props, key);
  }
  props.children = children;
  return JsxRuntime.jsxs(type, props, key);
}

/**
 * The text slots the plugin could not type hold a string or a number (the block writes it), nothing (written as an
 * empty text), a signal (the block binds the text to it), or, rarely, an element or an array: those render unfolded
 * this time. Returns whether the values can go to the block; numbers and nothing become strings, in place (the
 * plugin's array is fresh).
 */
function normalizeText(desc, values) {
  const indices = desc.textValues;
  for (let i = 0; i < indices.length; i++) {
    const value = values[indices[i]];
    if (typeof value === 'object' && value !== null && !isSignal(value)) {
      return false;
    }
  }
  for (let i = 0; i < indices.length; i++) {
    const value = values[indices[i]];
    if (typeof value !== 'string' && !(typeof value === 'object' && value !== null)) {
      values[indices[i]] = value == null || typeof value === 'boolean' ? '' : '' + value;
    }
  }
  return true;
}

const none = Object.freeze([]);

/**
 * Projection mode (LoomList native rows): `block` returns the plain `{desc, values}` of a folded, hole-less tree instead
 * of an element, or `NOT_NATIVE` wherever it would unfold or carry holes. The row component's own JS runs, once per
 * item at data time, and native keeps the result (plan 7.2).
 */
const NOT_NATIVE = Object.freeze({notNative: true});
let projecting = false;

function setProjecting(on) {
  projecting = on;
}

/** Once per tree: the text mapper and the host types an element render would use. */
function prepare(desc) {
  if (desc.hasText) {
    const Text = require('../../Text/Text');
    setTextMapper(Text.loomBlockTextProps, Text.loomBlockTextStyle);
  }
  bindHost(desc.spec);
  desc.ready = true;
  if (__DEV__) {
    Devtools.foldCompiled(desc.type, desc.place);
  }
}

function project(desc, values, holes) {
  if (desc.view === null) {
    bindTypes(desc);
  }
  if (desc.unfold || !JsxRuntime.isFolding() || (holes !== null && holes !== undefined && holes.length !== 0)) {
    return NOT_NATIVE;
  }
  if (!desc.ready) {
    prepare(desc);
  }
  if (desc.textValues.length !== 0 && !normalizeText(desc, values)) {
    return NOT_NATIVE;
  }
  return {desc, values};
}

/** The element for one render of a compiled tree. `holes` is null when the tree has none. */
function block(desc, key, values, holes) {
  if (projecting) {
    return project(desc, values, holes);
  }
  if (desc.view === null) {
    bindTypes(desc);
  }
  if (desc.unfold || !JsxRuntime.isFolding()) {
    if (__DEV__) {
      Devtools.foldUnfolded();
    }
    return interpret(desc, desc.spec, values, holes, key);
  }
  if (!desc.ready) {
    prepare(desc);
  }
  if (desc.textValues.length !== 0 && !normalizeText(desc, values)) {
    if (__DEV__) {
      Devtools.foldUnfolded();
    }
    return interpret(desc, desc.spec, values, holes, key);
  }
  for (let i = 0; i < desc.textHoles.length; i++) {
    const at = desc.textHoles[i];
    holes[at] = real.jsx('LoomTextSlot', {children: holes[at]}); // the text host context for what the hole holds
  }
  return holes === null ? real.jsx(desc.type, {desc, v: values}, key) : real.jsxs(desc.type, {desc, v: values, children: holes}, key);
}

/** Development: the plugin could not compile a tree, which stays unfolded (reported once, with the place). */
function fallback(reason, place) {
  if (__DEV__) {
    Devtools.foldCompileFallback(reason, place);
  }
}

module.exports = {define, block, fallback, NOT_NATIVE, setProjecting, s: slot, ss: signalSlot, x: textSlot, h: hole, none};
