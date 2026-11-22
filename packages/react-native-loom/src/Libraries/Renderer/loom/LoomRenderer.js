/**
 * Loom's JS renderer: the `ReactFabric` module's exports on top of
 * react-reconciler and our host config.
 */
'use strict';

const createReconciler = require('react-reconciler');
const {
  ErrorDialog,
  createPublicRootInstance,
  UIManager,
  getNodeFromPublicInstance,
  getNativeTagFromPublicInstance,
  getInternalInstanceHandleFromPublicInstance,
} = require('./LoomRNContract');
const {hostConfig, getPublicInstance, getPublicTextInstance} = require('./LoomHostConfig');
const {registerRoot, unregisterRoot} = require('./LoomTypes');
const {createDispatch} = require('./LoomEvents');
const {takeProfile} = require('./LoomBuffer');

const HOST_TEXT = 6;
const CONCURRENT_ROOT = 1;

// Profiling builds only: the time spent inside the host config (the writer is called from it), outermost calls only.
const hostProfile = {hostMs: 0, hostCalls: 0};
let config = hostConfig;
if (global.__LOOM_PROFILE === true) {
  config = {};
  let depth = 0;
  for (const key of Object.keys(hostConfig)) {
    const member = hostConfig[key];
    config[key] =
      typeof member !== 'function'
        ? member
        : function profiledHostFunction(a, b, c, d, e, f, g) {
            if (depth++ > 0) {
              try {
                return member(a, b, c, d, e, f, g);
              } finally {
                depth--;
              }
            }
            const start = global.performance.now();
            try {
              return member(a, b, c, d, e, f, g);
            } finally {
              hostProfile.hostMs += global.performance.now() - start;
              hostProfile.hostCalls++;
              depth--;
            }
          };
  }
}
const reconciler = createReconciler(
  __DEV__ ? {...config, extraDevToolsConfig: require('./LoomInspector')} : config,
);
reconciler.injectIntoDevTools();
UIManager.registerEventHandler(createDispatch(reconciler));

const roots = new Map(); // root tag -> {container, root}

function reportGlobalError(error) {
  if (typeof reportError === 'function') {
    reportError(error);
  } else {
    console.error(error);
  }
}

function onUncaughtError(error, info) {
  if (ErrorDialog.showErrorDialog({errorBoundary: null, error, componentStack: info.componentStack != null ? info.componentStack : ''}) !== false) {
    reportGlobalError(error);
  }
}

function onCaughtError(error, info) {
  if (ErrorDialog.showErrorDialog({errorBoundary: info.errorBoundary, error, componentStack: info.componentStack != null ? info.componentStack : ''}) !== false) {
    console.error(error);
  }
}

function noop() {}

/** `concurrentRoot` is ignored: roots are always concurrent. */
function render(element, rootTag, callback, concurrentRoot, options) {
  let entry = roots.get(rootTag);
  if (entry === undefined) {
    const container = {containerTag: rootTag, publicInstance: createPublicRootInstance(rootTag)};
    const root = reconciler.createContainer(
      container,
      CONCURRENT_ROOT,
      null,
      false,
      null,
      '',
      options != null && options.onUncaughtError !== undefined ? options.onUncaughtError : onUncaughtError,
      options != null && options.onCaughtError !== undefined ? options.onCaughtError : onCaughtError,
      options != null && options.onRecoverableError !== undefined ? options.onRecoverableError : reportGlobalError,
      noop,
    );
    entry = {container, root};
    roots.set(rootTag, entry);
    registerRoot(rootTag, container);
  }
  reconciler.updateContainer(element, entry.root, null, callback);
  return reconciler.getPublicRootInstance(entry.root);
}

function stopSurface(rootTag) {
  const entry = roots.get(rootTag);
  if (entry !== undefined) {
    reconciler.updateContainer(null, entry.root, null, () => {
      entry.container.publicInstance = null;
      roots.delete(rootTag);
      unregisterRoot(rootTag);
    });
  }
}

function createPortal(children, rootTag, key) {
  return reconciler.createPortal(children, rootTag, null, key !== undefined ? key : null);
}

function dispatchCommand(handle, command, args) {
  const node = getNodeFromPublicInstance(handle);
  if (node != null) {
    UIManager.dispatchCommand(node, command, args);
  }
}

function sendAccessibilityEvent(handle, eventType) {
  const node = getNodeFromPublicInstance(handle);
  if (node != null) {
    UIManager.sendAccessibilityEvent(node, eventType);
  }
}

function findHostInstance_DEPRECATED(componentOrHandle) {
  if (componentOrHandle == null) {
    return null;
  }
  const canonical = componentOrHandle.canonical;
  return canonical != null && canonical.publicInstance != null
    ? canonical.publicInstance
    : reconciler.findHostInstance(componentOrHandle);
}

function findNodeHandle(componentOrHandle) {
  if (componentOrHandle == null) {
    return null;
  }
  if (typeof componentOrHandle === 'number') {
    return componentOrHandle;
  }
  const canonical = componentOrHandle.canonical;
  if (canonical != null && canonical.nativeTag != null) {
    return canonical.nativeTag;
  }
  const tag = getNativeTagFromPublicInstance(componentOrHandle);
  if (tag) {
    return tag;
  }
  const host = reconciler.findHostInstance(componentOrHandle);
  return host == null ? host : getNativeTagFromPublicInstance(host);
}

function getNodeFromInternalInstanceHandle(handle) {
  return handle && handle.stateNode && handle.stateNode.node;
}

function getPublicInstanceFromInternalInstanceHandle(handle) {
  const instance = handle.stateNode;
  if (instance == null) {
    return null;
  }
  return handle.tag === HOST_TEXT ? getPublicTextInstance(instance) : getPublicInstance(instance);
}

function getPublicInstanceFromRootTag(rootTag) {
  const entry = roots.get(rootTag);
  return entry !== undefined ? entry.container.publicInstance : null;
}

function isChildPublicInstance(parent, child) {
  if (!__DEV__) {
    throw new Error('isChildPublicInstance() is not available in production.');
  }
  const parentFiber = getInternalInstanceHandleFromPublicInstance(parent);
  for (let fiber = getInternalInstanceHandleFromPublicInstance(child); fiber != null; fiber = fiber.return) {
    if (fiber === parentFiber || fiber === parentFiber.alternate) {
      return true;
    }
  }
  return false;
}

if (takeProfile() !== null) {
  global.__loomProfile = () => {
    const js = {...takeProfile(), ...hostProfile};
    hostProfile.hostMs = hostProfile.hostCalls = 0;
    return {js, native: UIManager.loomCommitStats()};
  };
}

module.exports = {
  render,
  stopSurface,
  unmountComponentAtNode: stopSurface,
  createPortal,
  dispatchCommand,
  sendAccessibilityEvent,
  findHostInstance_DEPRECATED,
  findNodeHandle,
  getNodeFromInternalInstanceHandle,
  getPublicInstanceFromInternalInstanceHandle,
  getPublicInstanceFromRootTag,
  isChildPublicInstance,
  reconciler,
};
