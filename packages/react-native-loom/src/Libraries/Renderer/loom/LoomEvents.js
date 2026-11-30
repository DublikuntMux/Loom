/**
 * Event dispatch: native calls `dispatch(handle, topLevelType, payload, category)`
 * for every event. `handle` is the fiber stored at `CREATE`.
 */
'use strict';

const {DiscreteEventPriority, ContinuousEventPriority, DefaultEventPriority, IdleEventPriority} = require('react-reconciler/constants');
const {RawEventEmitter, ViewConfigRegistry, FeatureFlags, dispatchNativeEvent} = require('./LoomRNContract');
const SyntheticEvent = require('./LoomSyntheticEvent');
const {eventPath, collectTwoPhase, collectDirect, executeDispatches, rethrowCaughtError} = require('./LoomEventUtils');
const {extractResponderEvents} = require('./LoomResponder');
const {getPublicInstance, getCurrentUpdatePriority, setCurrentUpdatePriority} = require('./LoomHostConfig');

// The `category` native assigns to an event, as Fabric's event pipeline does.
const CATEGORY_PRIORITY = [DefaultEventPriority, DiscreteEventPriority, ContinuousEventPriority, IdleEventPriority];

/** The bridge event for a native event: its registration names come from the view config registry. */
function extractBridgeEvent(topLevelType, handle, nativeEvent, eventTarget) {
  const bubbling = ViewConfigRegistry.customBubblingEventTypes[topLevelType];
  const directConfig = ViewConfigRegistry.customDirectEventTypes[topLevelType];
  if (!bubbling && !directConfig) {
    throw new Error(`Unsupported top level event type "${topLevelType}" dispatched`);
  }
  const event = new SyntheticEvent(bubbling || directConfig, handle, nativeEvent, eventTarget);
  if (bubbling) {
    const names = bubbling.phasedRegistrationNames;
    if (names) {
      collectTwoPhase(event, eventPath(handle), !!names.skipBubbling);
    }
  } else {
    collectDirect(event);
  }
  return event;
}

function extractAndRun(handle, topLevelType, nativeEvent, eventTarget) {
  const queue = [];
  extractResponderEvents(topLevelType, handle, nativeEvent, eventTarget, queue);
  if (handle !== null) {
    queue.push(extractBridgeEvent(topLevelType, handle, nativeEvent, eventTarget));
  }
  for (let i = 0; i < queue.length; i++) {
    executeDispatches(queue[i]);
  }
  rethrowCaughtError();
}

// As in Fabric: with the flag on, events go to RN's EventTarget dispatch, not the plugins below.
let eventTargetDispatching = null;

function dispatchInBatch(handle, topLevelType, nativeEvent) {
  const instance = handle !== null ? handle.stateNode : null;
  const eventTarget = instance != null && instance.type !== undefined ? getPublicInstance(instance) : null;
  const rawEvent = {eventName: topLevelType, nativeEvent};
  RawEventEmitter.emit(topLevelType, rawEvent);
  RawEventEmitter.emit('*', rawEvent);
  if (eventTargetDispatching === null) {
    eventTargetDispatching = FeatureFlags.enableNativeEventTargetEventDispatching();
  }
  if (eventTargetDispatching) {
    dispatchNativeEvent(eventTarget, topLevelType, nativeEvent);
  } else {
    extractAndRun(handle, topLevelType, nativeEvent, eventTarget);
  }
}

function ccStale(handle) { // CCPROBE
  for (let node = handle; node != null; node = node.return) { // CCPROBE
    const props = node.memoizedProps; // CCPROBE
    if (props != null && props.loomCell !== undefined) { // CCPROBE
      return props.loomCell.needsCatchUp() ? 1 : 0; // CCPROBE
    } // CCPROBE
  } // CCPROBE
  return -1; // CCPROBE
} // CCPROBE

function createDispatch(reconciler) {
  return function dispatch(handle, topLevelType, payload, category) {
    const previousPriority = getCurrentUpdatePriority();
    // A deleted node has no state: the raw events still go out and nothing else runs.
    const target = handle != null && handle.stateNode != null ? handle : null;
    const nativeEvent = payload != null && typeof payload === 'object' ? payload : {};
    const ccT0 = performance.now(); // CCPROBE
    const ccCaught = topLevelType === 'topTouchStart' ? ccStale(target) : -1; // CCPROBE
    setCurrentUpdatePriority(CATEGORY_PRIORITY[category] || DefaultEventPriority);
    try {
      reconciler.batchedUpdates(() => dispatchInBatch(target, topLevelType, nativeEvent));
    } finally {
      setCurrentUpdatePriority(previousPriority);
    }
    if (topLevelType === 'topTouchStart') { // CCPROBE
      console.log('[cc] touchStart ms=' + (performance.now() - ccT0).toFixed(3) + ' staleCell=' + ccCaught); // CCPROBE
    } // CCPROBE
  };
}

module.exports = {createDispatch};
