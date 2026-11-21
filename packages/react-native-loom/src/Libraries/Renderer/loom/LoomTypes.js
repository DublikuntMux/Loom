/**
 * Type records (one per host type name, built from the view config), tag
 * allocation, and the instance classes.
 */
'use strict';

const {
  ViewConfigRegistry,
  insetsDiffer,
  pointsDiffer,
  sizesDiffer,
  matricesDiffer,
} = require('./LoomRNContract');
const {defineKey, defineType, styleTable} = require('./LoomBuffer');

let nextTag = 2;

/** The first of `count` consecutive tags. Tags step by 2 and are never reused. */
function allocateTags(count) {
  const first = nextTag;
  nextTag += 2 * count;
  return first;
}

const seenStyleAttributes = new WeakSet();
const warnedNested = new Set();

function isKnownDiffer(diff) {
  return (
    diff === insetsDiffer ||
    diff === pointsDiffer ||
    diff === sizesDiffer ||
    diff === matricesDiffer
  );
}

/**
 * Adds the valid attributes in `valid` to the three maps. A nested attribute
 * set (an object with neither `process` nor `diff`) is not supported.
 */
function collectAttributes(valid, attrs, processes, diffs, owner) {
  for (const name in valid) {
    const config = valid[name];
    if (config == null || config === false) {
      continue;
    }
    if (name === 'style' && attrs !== styleTable.attrs) {
      continue; // the style section is handled separately
    }
    if (typeof config === 'object' && typeof config.process !== 'function' && typeof config.diff !== 'function') {
      if (__DEV__ && !warnedNested.has(owner + '.' + name)) {
        warnedNested.add(owner + '.' + name);
        console.error(
          `Loom: the view config of "${owner}" has a nested attribute set "${name}", which this renderer does not support.`,
        );
      }
      continue;
    }
    attrs[name] = defineKey(name);
    if (typeof config === 'object') {
      if (typeof config.process === 'function') {
        processes[name] = config.process;
      }
      if (typeof config.diff === 'function' && !isKnownDiffer(config.diff)) {
        diffs[name] = config.diff;
      }
    }
  }
}

function hasKeys(object) {
  for (const key in object) {
    return true;
  }
  return false;
}

function addStyleAttributes(style, owner) {
  if (style == null || typeof style !== 'object' || seenStyleAttributes.has(style)) {
    return;
  }
  seenStyleAttributes.add(style);
  collectAttributes(style, styleTable.attrs, styleTable.process, {}, owner + ".style");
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
    collectAttributes(valid, attrs, processes, diffs, name);
    addStyleAttributes(valid.style, name);
    type = {
      id: defineType(name),
      name,
      viewConfig,
      attrs,
      process: hasKeys(processes) ? processes : null,
      diffs: hasKeys(diffs) ? diffs : null,
    };
    types.set(name, type);
  }
  return type;
}

function loomNode(tag) {
  return global.nativeFabricUIManager.loomNode(tag);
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
  this.children = [];
  this.publicInstance = null;
  this.container = container;
  this._node = null;
}

function TextInstance(tag, text, handle, container) {
  this.nativeTag = tag;
  this.text = text;
  this.internalInstanceHandle = handle;
  this.placed = false;
  this.hidden = false;
  this.publicInstance = null;
  this.container = container;
  this._node = null;
}

function nodeGetter() {
  return this._node !== null ? this._node : (this._node = loomNode(this.nativeTag));
}

function publicRootGetter() {
  return this.container.publicInstance;
}

Object.defineProperties(Instance.prototype, {
  // Only host components have `canonical`; Fabric's text state has `node` alone.
  canonical: {get: thisGetter},
  node: {get: nodeGetter},
  viewConfig: {get: viewConfigGetter},
  publicRootInstance: {get: publicRootGetter},
});
Object.defineProperties(TextInstance.prototype, {
  node: {get: nodeGetter},
  publicRootInstance: {get: publicRootGetter},
});

function thisGetter() {
  return this;
}

function viewConfigGetter() {
  return this.type.viewConfig;
}

module.exports = {allocateTags, getType, Instance, TextInstance};
