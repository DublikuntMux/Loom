/**
 * Type records (one per host type name, built from the view config), tag
 * allocation, root containers, and the instance classes.
 */
'use strict';

const {ViewConfigRegistry, insetsDiffer, pointsDiffer, sizesDiffer, matricesDiffer} = require('./LoomRNContract');
const {defineKey, defineType, styleTable} = require('./LoomBuffer');

let nextTag = 2;

/** The first of `count` consecutive tags. Tags step by 2 and are never reused. */
function allocateTags(count) {
  const first = nextTag;
  nextTag += 2 * count;
  return first;
}

// Root containers by root tag. Inside a portal the host config receives the
// portal's container, which is a bare root tag; this maps it back.
const roots = new Map();

function registerRoot(tag, container) {
  roots.set(tag, container);
}

function unregisterRoot(tag) {
  roots.delete(tag);
}

function resolveContainer(container) {
  return typeof container === 'number' ? roots.get(container) : container;
}

// Style attributes are captured when a type is first registered, so a
// StyleSheet.setStyleAttributePreprocessor call after the first render is missed
// (Fabric reads ReactNativeStyleAttributes live).
const seenStyles = new WeakSet();
const warned = new Set();

/**
 * Adds the valid attributes to the three maps. A nested attribute set (an
 * object with neither `process` nor `diff`) is not supported.
 */
function collect(valid, attrs, processes, diffs, owner) {
  for (const name in valid) {
    const config = valid[name];
    if (!config || (name === 'style' && attrs !== styleTable.attrs)) {
      continue;
    }
    const isObject = typeof config === 'object';
    if (isObject && typeof config.process !== 'function' && typeof config.diff !== 'function') {
      if (__DEV__ && !warned.has(owner + name)) {
        warned.add(owner + name);
        console.error(`Loom: "${owner}" has a nested attribute set "${name}", which this renderer does not support.`);
      }
      continue;
    }
    attrs[name] = defineKey(name);
    if (isObject && typeof config.process === 'function') {
      processes[name] = config.process;
    }
    const diff = isObject ? config.diff : undefined;
    if (typeof diff === 'function' && diff !== insetsDiffer && diff !== pointsDiffer && diff !== sizesDiffer && diff !== matricesDiffer) {
      diffs[name] = diff;
    }
  }
}

function orNull(map) {
  for (const key in map) {
    return map;
  }
  return null;
}

const types = new Map();

/** The record for a host type name: `{id, name, viewConfig, attrs, process, diffs}`. */
function getType(name) {
  let type = types.get(name);
  if (type === undefined) {
    const viewConfig = ViewConfigRegistry.get(name);
    const valid = viewConfig.validAttributes;
    const attrs = Object.create(null);
    const processes = Object.create(null);
    const diffs = Object.create(null);
    collect(valid, attrs, processes, diffs, name);
    if (valid.style != null && typeof valid.style === 'object' && !seenStyles.has(valid.style)) {
      seenStyles.add(valid.style);
      collect(valid.style, styleTable.attrs, styleTable.process, {}, name + '.style');
    }
    type = {id: defineType(name), name, viewConfig, attrs, process: orNull(processes), diffs: orNull(diffs)};
    types.set(name, type);
  }
  return type;
}

/**
 * Field names match Fabric's `canonical` object, so code that reads
 * `fiber.stateNode.node`, `stateNode.canonical.nativeTag`, `currentProps`,
 * `publicInstance` or `publicRootInstance` directly works unchanged.
 */
function Instance(tag, type, props, handle, container) {
  this.nativeTag = tag;
  this.type = type;
  this.currentProps = props;
  this.propCount = 0;
  this.internalInstanceHandle = handle;
  this.placed = false;
  this.hidden = false;
  this.children = null; // an array from the first appendInitialChild
  this.publicInstance = null;
  this.container = resolveContainer(container);
  this._node = null;
}

function TextInstance(tag, text, handle, container) {
  this.nativeTag = tag;
  this.text = text;
  this.internalInstanceHandle = handle;
  this.placed = false;
  this.hidden = false;
  this.publicInstance = null;
  this.container = resolveContainer(container);
  this._node = null;
}

const accessors = {
  node: {
    get() {
      if (this._node === null) {
        // Libraries turn the handle into a ShadowNode, which needs the component name and the fiber.
        const name = this.type !== undefined ? this.type.name : 'RCTRawText';
        this._node = global.nativeFabricUIManager.loomNode(this.nativeTag, name, this.internalInstanceHandle);
      }
      return this._node;
    },
  },
  publicRootInstance: {
    get() {
      return this.container.publicInstance;
    },
  },
};
Object.defineProperties(TextInstance.prototype, accessors);
// Only host components have `canonical`: Fabric's text state is `{node}` alone.
Object.defineProperties(Instance.prototype, {
  ...accessors,
  canonical: {get() { return this; }},
  viewConfig: {get() { return this.type.viewConfig; }},
});

module.exports = {allocateTags, registerRoot, unregisterRoot, resolveContainer, getType, Instance, TextInstance};
