/**
 * Inspector data for the element inspector and DevTools' inspect-on-device.
 * Development builds only; supplied to the reconciler as `extraDevToolsConfig`.
 */
'use strict';

const RNContract = require('./LoomRNContract');
const {UIManager} = RNContract;
const getNodeFromPublicInstance = require('./LoomFirstCall').onFirstCall(RNContract, 'getNodeFromPublicInstance');

const EMPTY = Object.freeze({});

function nameOf(fiber) {
  const type = fiber.type;
  return typeof type === 'string' ? type : (type != null && (type.displayName || type.name)) || null;
}

function ownerChain(fiber) {
  const chain = [];
  for (let current = fiber; current != null; current = current._debugOwner) {
    chain.push(current);
  }
  return chain;
}

function componentStack(fiber) {
  let stack = '';
  for (let current = fiber; current != null; current = current.return) {
    const name = nameOf(current);
    if (name !== null && current.tag !== 3) {
      stack += '\n    in ' + name;
    }
  }
  return stack;
}

function hostProps(fiber) {
  return fiber.stateNode != null && fiber.stateNode.currentProps != null ? fiber.stateNode.currentProps : EMPTY;
}

function getInspectorDataForInstance(closestInstance) {
  if (!closestInstance) {
    return {hierarchy: [], props: EMPTY, selectedIndex: null, componentStack: ''};
  }
  const chain = ownerChain(closestInstance);
  let selected = chain[0];
  for (let i = chain.length - 1; i > 1; i--) {
    if (chain[i].tag !== 5) {
      selected = chain[i];
      break;
    }
  }
  const hierarchy = chain.map(fiber => ({
    name: nameOf(fiber),
    getInspectorData: findNodeHandle => ({
      props: hostProps(fiber),
      measure: callback => {
        const node = fiber.stateNode != null ? fiber.stateNode.node : null;
        if (node != null) {
          UIManager.measure(node, (x, y, width, height, left, top) => callback(x, y, width, height, left, top));
        }
      },
    }),
  }));
  return {
    closestInstance: selected,
    hierarchy,
    props: hostProps(selected),
    selectedIndex: chain.indexOf(selected),
    componentStack: componentStack(closestInstance),
  };
}

function getInspectorDataForViewAtPoint(inspectedView, locationX, locationY, callback) {
  const node = getNodeFromPublicInstance(inspectedView);
  if (!node) {
    console.error('getInspectorDataForViewAtPoint expects to receive a host component');
    return;
  }
  UIManager.findNodeAtPoint(node, locationX, locationY, handle => {
    const found = handle != null && handle.stateNode != null ? handle.stateNode : null;
    if (found === null || found.node == null) {
      callback({pointerY: locationY, frame: {left: 0, top: 0, width: 0, height: 0}, ...getInspectorDataForInstance(null)});
      return;
    }
    UIManager.measure(found.node, (x, y, width, height, pageX, pageY) => {
      callback({
        ...getInspectorDataForInstance(found.internalInstanceHandle),
        pointerY: locationY,
        frame: {left: pageX, top: pageY, width, height},
        touchedViewTag: found.nativeTag,
        closestPublicInstance: found.publicInstance,
      });
    });
  });
}

module.exports = {getInspectorDataForInstance, getInspectorDataForViewAtPoint};
