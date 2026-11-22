/**
 * The reconciler's host config (mutation mode). Instances are plain JS objects;
 * nothing reaches native during render. A commit's mutations are written into
 * the commit buffer and sent once from `resetAfterCommit`.
 */
'use strict';

const {DefaultEventPriority} = require('react-reconciler/constants');
const {createPublicInstance, createPublicTextInstance, deepFreezeAndThrowOnMutationInDev} = require('./LoomRNContract');
const {
  OP_CREATE,
  OP_CREATE_TEXT,
  OP_TEXT,
  OP_APPEND,
  OP_INSERT,
  OP_REMOVE,
  OP_HIDE,
  OP_UNHIDE,
  sideIndex,
  writeProps,
  writeUpdate,
  writeOp,
  writeCreate,
  writeCreateText,
  hasOps,
  commit,
} = require('./LoomBuffer');
const {allocateTags, getType, Instance, TextInstance, resolveContainer} = require('./LoomTypes');
const {createBlockInstance, placeBlock, updateBlock} = require('./LoomBlock');

const ROOT_CONTEXT = {isInAParentText: false};
const TEXT_CONTEXT = {isInAParentText: true};
const TEXT_TYPES = new Set(['LoomText', 'AndroidTextInput', 'RCTMultilineTextInputView', 'RCTSinglelineTextInputView', 'RCTText', 'RCTVirtualText']);

// Profiling builds: `global.__loomDumpHost` logs the type and props of every created host instance, so the
// bench can compare what the renderer creates with and without the W1 elisions (sorted keys, functions as markers).
const dumpHost = global.__LOOM_PROFILE === true;
function dump(instance) {
  if (global.__loomDumpHost === true) {
    const replacer = (key, value) =>
      key === 'children' && value !== null && typeof value === 'object'
        ? '[children]' // elements: not walked (their owner fibers reach live instances)
        : typeof value === 'function'
          ? '[fn]'
          : value !== null && typeof value === 'object' && !Array.isArray(value)
            ? Object.keys(value).sort().reduce((sorted, name) => {
                if (name !== 'ref') {
                  sorted[name] = value[name];
                }
                return sorted;
              }, {})
            : value;
    console.log('[hostdump] ' + instance.type.name + ' ' + JSON.stringify(instance.currentProps, replacer));
  }
  return instance;
}

let updatePriority = 0;

function getCurrentUpdatePriority() {
  return updatePriority;
}

function setCurrentUpdatePriority(priority) {
  updatePriority = priority;
}

function resolveUpdatePriority() {
  // Every native event reaches JS through dispatch, which sets the priority.
  return updatePriority !== 0 ? updatePriority : DefaultEventPriority;
}

function getChildHostContext(parent, type) {
  const isText = TEXT_TYPES.has(type);
  return parent.isInAParentText === isText ? parent : isText ? TEXT_CONTEXT : ROOT_CONTEXT;
}

/** The host element of an elided `Text` (see LoomJsxRuntime): a virtual text inside another text, without the top-level defaults. */
function createText(props, container, hostContext, fiber) {
  if (!hostContext.isInAParentText) {
    return new Instance(allocateTags(2), getType('RCTText'), props, fiber, container);
  }
  const virtualProps = {};
  for (const key in props) {
    if (key !== 'accessible' && key !== 'allowFontScaling' && key !== 'ellipsizeMode') {
      virtualProps[key] = props[key];
    }
  }
  return new Instance(allocateTags(2), getType('RCTVirtualText'), virtualProps, fiber, container);
}

function createInstance(type, props, container, hostContext, fiber) {
  if (type === 'LoomText') {
    return dumpHost ? dump(createText(props, container, hostContext, fiber)) : createText(props, container, hostContext, fiber);
  }
  if (type === 'LoomBlock') {
    return createBlockInstance(props, container, fiber);
  }
  if (__DEV__) {
    deepFreezeAndThrowOnMutationInDev(props);
  }
  // A text view reserves a second tag: its single raw-text child can be created by the view's own CREATE.
  const instance = new Instance(allocateTags(TEXT_TYPES.has(type) ? 2 : 1), getType(type), props, fiber, container);
  return dumpHost ? dump(instance) : instance;
}

function createTextInstance(text, container, hostContext, fiber) {
  if (__DEV__ && !hostContext.isInAParentText) {
    console.error('Text strings must be rendered within a <Text> component.');
  }
  return new TextInstance(allocateTags(1), text, fiber, container);
}

function appendInitialChild(parent, child) {
  if (parent.block !== undefined) {
    parent.holes.push(child);
    return;
  }
  if (parent.children === null) {
    parent.children = [child];
  } else {
    parent.children.push(child);
  }
}

/**
 * Writes a node and its pending subtree, linking each node to its parent in its own `CREATE`:
 * `parentTag` is the node's parent (0: none, the caller places it with an `INSERT`).
 */
function place(node, parentTag) {
  if (node.block !== undefined) {
    node.placed = true;
    placeBlock(node, place, parentTag);
    return;
  }
  const tag = node.nativeTag;
  if (node.type === undefined) {
    writeCreateText(tag, sideIndex(node.text), parentTag);
    if (node.hidden) {
      writeOp(OP_HIDE, tag);
    }
    node.placed = true;
    return;
  }
  const children = node.children;
  let inlineText = -1;
  if (children !== null && children.length === 1 && children[0].type === undefined && !children[0].hidden && TEXT_TYPES.has(node.type.name)) {
    // The text view's only child is a string: it goes into this CREATE and gets the reserved tag `tag + 2`.
    const text = children[0];
    inlineText = sideIndex(text.text);
    text.nativeTag = tag + 2;
    text.placed = true;
    node.children = null;
  }
  writeCreate(tag, node.type.id, sideIndex(node.internalInstanceHandle), parentTag, inlineText);
  node.propCount = writeProps(node.type, node.currentProps);
  if (node.hidden) {
    writeOp(OP_HIDE, tag);
  }
  node.placed = true;
  const pending = node.children;
  if (pending !== undefined && pending !== null) {
    node.children = null;
    for (let i = 0; i < pending.length; i++) {
      place(pending[i], tag);
    }
  }
}

function containerTag(container) {
  return typeof container === 'number' ? container : container.containerTag;
}

function appendChild(parent, child) {
  if (parent.block !== undefined) {
    throw new Error('LoomBlock: mounting a hole after the block was created is not supported yet.');
  }
  if (!child.placed) {
    place(child, parent.nativeTag);
    return;
  }
  writeOp(OP_APPEND, parent.nativeTag, child.nativeTag);
}

function appendChildToContainer(container, child) {
  if (!child.placed) {
    place(child, containerTag(container));
    return;
  }
  writeOp(OP_APPEND, containerTag(container), child.nativeTag);
}

function insertBefore(parent, child, before) {
  if (parent.block !== undefined) {
    throw new Error('LoomBlock: inserting a hole is not supported yet.');
  }
  if (!child.placed) {
    place(child, 0);
  }
  writeOp(OP_INSERT, parent.nativeTag, child.nativeTag, before.nativeTag);
}

function insertInContainerBefore(container, child, before) {
  if (!child.placed) {
    place(child, 0);
  }
  writeOp(OP_INSERT, containerTag(container), child.nativeTag, before.nativeTag);
}

function removeChild(parent, child) {
  writeOp(OP_REMOVE, parent.block !== undefined ? child.holeParent : parent.nativeTag, child.nativeTag);
}

function removeChildFromContainer(container, child) {
  writeOp(OP_REMOVE, containerTag(container), child.nativeTag);
}

/** True for two arrays of the same length whose elements are identical, or two objects with identical members. */
function sameContents(a, b) {
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) {
        return false;
      }
    }
    return true;
  }
  if (Array.isArray(b)) {
    return false;
  }
  let count = 0;
  for (const key in a) {
    count++;
    if (a[key] !== b[key]) {
      return false;
    }
  }
  for (const key in b) {
    count--;
  }
  return count === 0;
}

/** No prop of `newProps` differs from `oldProps` in a way the writer would write (see `commitUpdate`). */
function sameProps(oldProps, newProps, propCount) {
  let count = 0;
  for (const key in newProps) {
    count++;
    const value = newProps[key];
    const before = oldProps[key];
    if (value === before || key === 'children') {
      continue;
    }
    if (typeof value === 'function' && typeof before === 'function') {
      continue;
    }
    if (!sameContents(before, value)) {
      return false;
    }
  }
  return count === propCount;
}

// Profiling builds: how many commitUpdate calls there were, how many changed nothing (identical props), and
// how many reached the writer but still wrote nothing.
const updateStats = global.__LOOM_PROFILE === true ? {calls: 0, identical: 0, wroteNothing: 0, wrote: 0} : null;
if (updateStats !== null) {
  global.__loomUpdateStats = updateStats;
}

function commitUpdate(instance, type, oldProps, newProps) {
  if (instance.block !== undefined) {
    instance.currentProps = newProps;
    updateBlock(instance, oldProps, newProps);
    return;
  }
  if (__DEV__) {
    deepFreezeAndThrowOnMutationInDev(newProps);
  }
  if (updateStats !== null) {
    updateStats.calls++;
  }
  // React calls this whenever the props object changed identity, and most of the time nothing changed: the
  // values are identical, or fresh copies with the same contents (a style array of the same layers, an
  // object with the same members, a new function where there was one). One pass over the keys decides that
  // and nothing is written or touched; anything else goes to the writer, which makes the exact decision.
  if (sameProps(oldProps, newProps, instance.propCount)) {
    instance.currentProps = newProps;
    if (updateStats !== null) {
      updateStats.identical++;
    }
    return;
  }
  instance.currentProps = newProps;
  const wrote = writeUpdate(instance, oldProps, newProps);
  if (updateStats !== null) {
    if (wrote) {
      updateStats.wrote++;
    } else {
      updateStats.wroteNothing++;
    }
  }
}

function commitTextUpdate(text, oldText, newText) {
  text.text = newText;
  writeOp(OP_TEXT, text.nativeTag, sideIndex(newText));
}

/** Hidden state is separate from props. An unplaced node is hidden when it is written. */
function hide(node) {
  if (node.placed) {
    writeOp(OP_HIDE, node.nativeTag);
  } else {
    node.hidden = true;
  }
}

function unhide(node) {
  if (node.placed) {
    writeOp(OP_UNHIDE, node.nativeTag);
  } else {
    node.hidden = false;
  }
}

function resetAfterCommit(container) {
  if (hasOps()) {
    commit(container.containerTag);
  }
}

function getPublicInstance(instance) {
  if (instance.publicInstance === null) {
    instance.publicInstance = createPublicInstance(
      instance.nativeTag,
      instance.type.viewConfig,
      instance.internalInstanceHandle,
      instance.container.publicInstance,
    );
  }
  return instance.publicInstance;
}

function getPublicTextInstance(instance) {
  if (instance.publicInstance === null) {
    instance.publicInstance = createPublicTextInstance(instance.internalInstanceHandle, instance.container.publicInstance);
  }
  return instance.publicInstance;
}

function detachDeletedInstance(instance) {
  instance.publicInstance = null;
  instance._node = null;
}

const {noop, returnFalse, returnNull, hooks: versionHooks} = require('./LoomReactVersion');

const hostConfig = {
  rendererVersion: '19.3.0',
  rendererPackageName: 'react-native-renderer',
  extraDevToolsConfig: null,
  supportsMutation: true,
  supportsPersistence: false,
  supportsHydration: false,
  supportsMicrotasks: true,
  supportsTestSelectors: false,
  isPrimaryRenderer: false,
  warnsIfNotActing: true,
  scheduleMicrotask: typeof queueMicrotask === 'function' ? queueMicrotask : setTimeout,
  scheduleTimeout: setTimeout,
  cancelTimeout: clearTimeout,
  noTimeout: -1,
  getPublicInstance,
  getRootHostContext: () => ROOT_CONTEXT,
  getChildHostContext,
  prepareForCommit: returnNull,
  resetAfterCommit,
  createInstance,
  createTextInstance,
  appendInitialChild,
  finalizeInitialChildren: returnFalse,
  shouldSetTextContent: returnFalse,
  appendChild,
  appendChildToContainer,
  insertBefore,
  insertInContainerBefore,
  removeChild,
  removeChildFromContainer,
  commitUpdate,
  commitTextUpdate,
  commitMount: noop,
  resetTextContent: noop,
  hideInstance: hide,
  hideTextInstance: hide,
  unhideInstance: unhide,
  unhideTextInstance: unhide,
  clearContainer: noop, // a new root has nothing to clear, as in Fabric
  detachDeletedInstance,
  getCurrentUpdatePriority,
  setCurrentUpdatePriority,
  resolveUpdatePriority,
  getInstanceFromNode: returnNull,
  beforeActiveInstanceBlur: noop,
  afterActiveInstanceBlur: noop,
  preparePortalMount: noop,
  prepareScopeUpdate: noop,
  getInstanceFromScope: returnNull,
  bindToConsole: (method, args, name) => Function.prototype.bind.apply(console[method], [console].concat(args)),

  ...versionHooks,
};

module.exports = {hostConfig, getPublicInstance, getPublicTextInstance, getCurrentUpdatePriority, setCurrentUpdatePriority};
