/**
 * The slice of RN's `NativeDOM` module the event path calls, answered from the fiber tree: a node
 * reference is `{tag, name, handle}` (`loomNode` in the fake UI manager) and `handle` is the host fiber.
 * In an app Loom's native renderer answers these (LoomRendererDOM.cpp).
 */
'use strict';

const HOST_COMPONENT = 5;

function hostParentHandle(handle) {
  for (let fiber = handle.return; fiber !== null; fiber = fiber.return) {
    if (fiber.tag === HOST_COMPONENT) {
      return fiber;
    }
  }
  return null;
}

function isAncestor(ancestor, descendant) {
  for (let fiber = hostParentHandle(descendant); fiber !== null; fiber = hostParentHandle(fiber)) {
    if (fiber === ancestor || fiber === ancestor.alternate) {
      return true;
    }
  }
  return false;
}

const DISCONNECTED = 1;
const PRECEDING = 2;
const FOLLOWING = 4;
const CONTAINS = 8;
const CONTAINED_BY = 16;

module.exports = {
  linkRootNode: () => ({}),
  setNativeProps: () => {},
  getParentNode: node => hostParentHandle(node.handle),
  compareDocumentPosition(node, other) {
    if (node === other || node.handle === other.handle) {
      return 0;
    }
    if (isAncestor(node.handle, other.handle)) {
      return CONTAINED_BY | FOLLOWING;
    }
    if (isAncestor(other.handle, node.handle)) {
      return CONTAINS | PRECEDING;
    }
    return DISCONNECTED;
  },
  // Every view is 100 x 100 at the origin: a touch at (10, 10) is inside Pressability's press region.
  measure: (node, callback) => callback(0, 0, 100, 100, 0, 0),
  getChildNodes: () => [],
  isConnected: () => true,
};
