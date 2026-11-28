/**
 * The runtime half of the compile-time fold (`react-native-loom/babel`, feature `fold`). The Babel plugin hoists one
 * descriptor per host tree to module scope (`define`) and replaces the JSX with `block(descriptor, ...)`: one
 * `LoomBlock` element holding a flat array of the dynamic values and the holes (components and expressions), with
 * the static props already inside the descriptor. Nothing is analysed at runtime.
 *
 * A descriptor is `[name, props, children, needsHandle, host, bound, kind, component]` per node (see LoomBlock.js
 * `defineBlock`): a prop value is `s(n)` for the n-th dynamic value, a child is a node, `h(k)` for the k-th hole or a
 * string. `kind` is 1 for a Text and 2 for a component the plugin could not type; `component` is the index of the
 * node's component in the module's `types` (a native component, or that component), read at the first render
 * (`bindTypes`): a string there is a native component and the node one of the tree's host nodes, anything else is
 * rendered as an element at the node's place, like a hole (`placeComponents`).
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
  desc.holeCount = 0; // the plugin's holes; the components that are not native come after them
  desc.typed = []; // {node, parent, at}: the nodes whose component is read at the first render
  desc.components = null; // {hole, type, props}: those that are not native
  if (spec[7] !== undefined) {
    desc.typed.push({node: spec, parent: null, at: -1});
  }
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
      if (child[7] !== undefined) {
        desc.typed.push({node: child, parent: node, at: i});
      }
      scan(child, desc, isText);
    } else if (isSlotValue(child)) {
      if (child.text) {
        desc.textValues.push(child.index);
      }
    } else if (typeof child === 'object') {
      desc.holeCount = Math.max(desc.holeCount, child.hole + 1);
      if (isText) {
        desc.textHoles.push(child.hole);
      }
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
  node[4] = node[6] === 1 ? 'LoomText' : typeof node[8] === 'string' ? node[8] : NativeView;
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
  const typed = desc.typed;
  for (let i = 0; i < typed.length; i++) {
    const {node, parent, at} = typed[i];
    const component = named === undefined ? undefined : named[node[7]];
    node[7] = undefined; // read once: a joined tree that copies the node finds it resolved
    if (typeof component === 'string') {
      // A native component (what `requireNativeComponent` returns): a host node of the tree, of that view config.
      node[0] = component;
      node[6] = 0;
      node[8] = component;
    } else if (node[6] === 2) {
      if (desc.components === null) {
        desc.components = [];
      }
      const index = desc.holeCount++;
      parent[2][at] = hole(index);
      desc.components.push({hole: index, type: component, props: node[1]});
    } else {
      // The plugin read a native component with children, which the module no longer names: render it as it is.
      node[8] = component;
      desc.unfold = true;
      if (__DEV__) {
        Devtools.foldCompileFallback('a native component is not native at runtime', desc.place);
      }
    }
  }
  desc.typed = none;
}

/**
 * The elements of the components that are not native, at their holes: `holes` is the plugin's fresh array (or null
 * when it has none), so it takes them in place.
 */
function placeComponents(desc, values, holes) {
  const components = desc.components;
  const all = holes === null || holes === undefined ? new Array(desc.holeCount) : holes;
  for (let i = 0; i < components.length; i++) {
    const component = components[i];
    const own = component.props;
    const props = {};
    for (const name in own) {
      props[name] = isSlotValue(own[name]) ? values[own[name].index] : own[name];
    }
    all[component.hole] = JsxRuntime.jsx(component.type, props, undefined);
  }
  return all;
}

const MEMO = Symbol.for('react.memo');
const FORWARD_REF = Symbol.for('react.forward_ref');

/**
 * The plain function of a pure row (marked `loomRow` by the plugin), unwrapping `memo` and `forwardRef` (a forwarded
 * ref is null: a native row has no instance to point it at), or null.
 */
function rowOf(type) {
  if (typeof type === 'function') {
    return type.loomRow === true ? type : null;
  }
  if (type === null || typeof type !== 'object' || type.loomRow !== true) {
    return null;
  }
  if (type.loomRender !== undefined) {
    return type.loomRender;
  }
  let inner = type;
  let render = null;
  while (inner !== null && typeof inner === 'object') {
    if (inner.$$typeof === MEMO) {
      inner = inner.type;
    } else if (inner.$$typeof === FORWARD_REF) {
      const forwarded = inner.render;
      render = props => forwarded(props, null);
      break;
    } else {
      break;
    }
  }
  if (render === null && typeof inner === 'function') {
    render = inner;
  }
  type.loomRender = render;
  return render;
}

/** The element of a hole-less or holey tree, as the JSX would have made it: `jsx` for one child, `jsxs` for a list. */
function interpret(desc, node, values, holes, key) {
  const props = {};
  const own = node[1];
  for (const name in own) {
    props[name] = isSlotValue(own[name]) ? values[own[name].index] : own[name];
  }
  const type = node[6] === 1 ? desc.text : node[8] !== undefined ? node[8] : desc.view;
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

/** A copy of a node tree with its dynamic slots moved up by `offset` (the values of the block it joins come first). */
function shiftSpec(node, offset) {
  const props = {};
  const own = node[1];
  for (const name in own) {
    props[name] = isSlotValue(own[name]) ? shiftSlot(own[name], offset) : own[name];
  }
  const kids = node[2];
  const children = new Array(kids.length);
  for (let i = 0; i < kids.length; i++) {
    const kid = kids[i];
    children[i] = Array.isArray(kid) ? shiftSpec(kid, offset) : isSlotValue(kid) ? shiftSlot(kid, offset) : kid;
  }
  const out = node.slice();
  out[1] = props;
  out[2] = children;
  return out;
}

function shiftSlot(value, offset) {
  const made = slot(value.index + offset);
  made.signal = value.signal;
  made.text = value.text;
  return made;
}

/** `node` with each hole replaced by its resolved subtree (or removed, for a hole that renders nothing). */
function fillHoles(node, resolved) {
  const kids = node[2];
  const children = [];
  for (let i = 0; i < kids.length; i++) {
    const kid = kids[i];
    if (Array.isArray(kid)) {
      children.push(fillHoles(kid, resolved));
    } else if (typeof kid === 'object' && !isSlotValue(kid)) {
      const inner = resolved[kid.hole];
      if (inner !== null) {
        children.push(inner);
      }
    } else {
      children.push(kid);
    }
  }
  const out = node.slice();
  out[2] = children;
  return out;
}

/**
 * A tree with holes as one native row: every hole must be nothing, or a component that is itself a pure row (marked
 * `loomRow`) and projects. Its tree is joined into this one at the hole (what React would render there is what the
 * hole's component returns), so the row is still one template and one record. The joined descriptor is built once per
 * combination of components and cached on the parent; the values of the children follow the parent's.
 */
function projectHoles(desc, values, holes) {
  const parts = [];
  const ids = [];
  for (let k = 0; k < holes.length; k++) {
    const element = holes[k];
    if (element === null || element === undefined || element === false || element === true) {
      parts.push(null);
      ids.push('-');
      continue;
    }
    if (typeof element !== 'object' || element === NOT_NATIVE || desc.textHoles.indexOf(k) >= 0) {
      return NOT_NATIVE;
    }
    let child;
    if (element.desc !== undefined) {
      child = element; // a folded branch (`a ? <View>...</View> : null`): already projected where it was evaluated
    } else {
      const row = rowOf(element.type);
      if (row === null) {
        return NOT_NATIVE;
      }
      child = row(element.props);
    }
    if (child == null || child === NOT_NATIVE || child.desc === undefined) {
      return NOT_NATIVE;
    }
    parts.push(child);
    ids.push(child.desc.type);
  }
  const id = ids.join(',');
  if (desc.joined === undefined) {
    desc.joined = new Map();
  }
  let joined = desc.joined.get(id);
  const all = values.slice();
  const resolved = new Array(parts.length);
  for (let k = 0; k < parts.length; k++) {
    const part = parts[k];
    if (part === null) {
      resolved[k] = null;
      continue;
    }
    if (joined === undefined) {
      resolved[k] = shiftSpec(part.desc.spec, all.length);
    }
    for (let i = 0; i < part.values.length; i++) {
      all.push(part.values[i]);
    }
  }
  if (joined === undefined) {
    joined = defineJoined(desc, fillHoles(desc.spec, resolved));
    desc.joined.set(id, joined);
  }
  if (joined.textValues.length !== 0 && !normalizeText(joined, all)) {
    return NOT_NATIVE;
  }
  return {desc: joined, values: all};
}

function defineJoined(parent, spec) {
  const joined = define(spec, undefined, parent.place);
  bindTypes(joined);
  prepare(joined);
  return joined;
}

function project(desc, values, holes) {
  if (desc.view === null) {
    bindTypes(desc);
  }
  if (desc.unfold || !JsxRuntime.isFolding()) {
    return NOT_NATIVE;
  }
  if (desc.components !== null) {
    holes = placeComponents(desc, values, holes);
  }
  if (holes !== null && holes !== undefined && holes.length !== 0) {
    return projectHoles(desc, values, holes);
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
  if (desc.components !== null) {
    holes = placeComponents(desc, values, holes);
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

module.exports = {define, block, fallback, rowOf, NOT_NATIVE, setProjecting, s: slot, ss: signalSlot, x: textSlot, h: hole, none};
