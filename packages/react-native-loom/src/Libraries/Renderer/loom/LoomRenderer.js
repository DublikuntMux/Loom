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
const {hostConfig, getPublicInstance, getPublicTextInstance, createHydratable} = require('./LoomHostConfig');
const Snapshot = require('./LoomSnapshot');
const {registerRoot, unregisterRoot} = require('./LoomTypes');
const {createDispatch} = require('./LoomEvents');
const {takeProfile} = require('./LoomBuffer');

const HOST_TEXT = 6;
const CONCURRENT_ROOT = 1;

const reconciler = createReconciler(
  __DEV__ ? {...hostConfig, extraDevToolsConfig: require('./LoomInspector')} : hostConfig,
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
  Snapshot.trace('uncaught error: ' + String(error && error.message ? error.message : error).slice(0, 200));
  if (ErrorDialog.showErrorDialog({errorBoundary: null, error, componentStack: info.componentStack != null ? info.componentStack : ''}) !== false) {
    reportGlobalError(error);
  }
}

function onCaughtError(error, info) {
  Snapshot.trace('caught error: ' + String(error && error.message ? error.message : error).slice(0, 200));
  if (ErrorDialog.showErrorDialog({errorBoundary: info.errorBoundary, error, componentStack: info.componentStack != null ? info.componentStack : ''}) !== false) {
    console.error(error);
  }
}

function noop() {}

/** Whether a recoverable error is React's hydration-mismatch report (its own wording, not ours). */
function isHydrationError(error) {
  if (error == null) {
    return false;
  }
  if (error.name === 'HydrationMismatchException') {
    return true;
  }
  const message = typeof error.message === 'string' ? error.message : '';
  return (
    message.indexOf('Hydration failed') === 0 ||
    message.indexOf('There was an error while hydrating') === 0 ||
    message.indexOf('Expected server HTML') === 0
  );
}

/**
 * The recoverable-error handler of a root: the first hydration mismatch is counted against the
 * route's snapshot (the store disables it at the second in a row) and the host's own handler still
 * runs. React has already switched this root to client rendering; nothing is rethrown.
 */
function recoverableFor(rootTag, options) {
  const user =
    options != null && options.onRecoverableError !== undefined ? options.onRecoverableError : reportGlobalError;
  let reported = false;
  return (error, errorInfo) => {
    Snapshot.trace(
      'recoverable error hydration=' + isHydrationError(error) + ': ' + String(error && error.message ? error.message : error).slice(0, 200) + ' cause=' + String(error != null && error.cause != null ? (error.cause.message || error.cause) : '').slice(0, 200) + ' stack=' + String(errorInfo && errorInfo.componentStack ? errorInfo.componentStack : '').slice(0, 600),
    );
    if (reported === false && isHydrationError(error)) {
      reported = true;
      const ui = global.nativeFabricUIManager;
      if (ui != null && typeof ui.loomSnapshotMismatch === 'function') {
        ui.loomSnapshotMismatch(rootTag, 1);
      }
    }
    user(error);
  };
}

// Capture reads the Suspense boundaries from the root fiber (see LoomSnapshot).
Snapshot.setRootFiberGetter(rootTag => {
  const entry = roots.get(rootTag);
  return entry !== undefined && entry.root != null ? entry.root.current : null;
});

/** `concurrentRoot` is ignored: roots are always concurrent. */
function render(element, rootTag, callback, concurrentRoot, options) {
  let entry = roots.get(rootTag);
  if (entry === undefined) {
    const container = {containerTag: rootTag, publicInstance: createPublicRootInstance(rootTag)};
    const ui = global.nativeFabricUIManager;
    const onRecoverableError = recoverableFor(rootTag, options);
    // A replayed surface: the native tree is already there and React hydrates it. A miss (or the
    // setting off) takes the normal path and arms capture for this launch.
    const replayed =
      ui != null && typeof ui.loomSnapshotReplayed === 'function' && ui.loomSnapshotReplayed(rootTag) === true;
    if (replayed) {
      // Apps with a JS splash read this to keep it off the replayed screen (see LoomSnapshot).
      Snapshot.setReplayed(true);
    }
    let tree = replayed && typeof ui.loomHydrationTree === 'function' ? ui.loomHydrationTree(rootTag) : null;
    let hydratable = tree != null ? createHydratable(tree, container) : null;
    Snapshot.trace(
      'render path replayed=' + replayed + ' tree=' + (tree == null ? 'null' : tree.length) + ' hydratable=' + (hydratable != null) + ' rootTag=' + rootTag,
    );
    if (hydratable != null) {
      container.hydratable = hydratable;
      Snapshot.trace('hydrate container created');
      Snapshot.setHydrating(true);
      const root = reconciler.createHydrationContainer(
        element,
        callback,
        container,
        CONCURRENT_ROOT,
        null,
        false,
        null,
        '',
        options != null && options.onUncaughtError !== undefined ? options.onUncaughtError : onUncaughtError,
        options != null && options.onCaughtError !== undefined ? options.onCaughtError : onCaughtError,
        onRecoverableError,
        noop, // onDefaultTransitionIndicator (0.34 has this slot before the two below)
        null,
        null,
      );
      entry = {container, root};
      roots.set(rootTag, entry);
      registerRoot(rootTag, container);
      return reconciler.getPublicRootInstance(entry.root);
    }
    Snapshot.arm(rootTag);
    const root = reconciler.createContainer(
      container,
      CONCURRENT_ROOT,
      null,
      false,
      null,
      '',
      options != null && options.onUncaughtError !== undefined ? options.onUncaughtError : onUncaughtError,
      options != null && options.onCaughtError !== undefined ? options.onCaughtError : onCaughtError,
      onRecoverableError,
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
    return {js: takeProfile(), native: UIManager.loomCommitStats()};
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
