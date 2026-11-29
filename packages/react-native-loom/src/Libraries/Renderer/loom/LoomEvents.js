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
const ListHost = require('./LoomListHost');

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

/**
 * LoomList's catch-up render (v2 plan 3.2): native binds items into recycled cells without React, so before an event
 * reaches a cell, the cell renders once with the item it shows now. Its handlers, its state and its item-scoped
 * signals then belong to that item. One render per interaction, none per scroll; nothing outside a cell is touched.
 */
function catchUp(reconciler, handle) {
  for (let node = handle; node != null; node = node.return) {
    const props = node.memoizedProps;
    if (props != null && props.loomCell !== undefined) {
      const cell = props.loomCell;
      if (cell.needsCatchUp()) {
        const flush = reconciler.flushSyncFromReconciler ?? reconciler.flushSync;
        flush(() => cell.render());
      }
      return;
    }
  }
}

/**
 * The events that start an interaction with a cell: a touch down, and any event that is not part of a gesture or a
 * scroll (focus, a text change). A touch move or end belongs to a gesture whose start caught up already; when the list
 * scrolled since, the gesture is a scroll, and the responder cancels the press.
 */
function startsInteraction(topLevelType) {
  if (topLevelType === 'topTouchStart' || topLevelType === 'topPointerDown') {
    return true;
  }
  return !(
    topLevelType.startsWith('topTouch') ||
    topLevelType.startsWith('topPointer') ||
    topLevelType.indexOf('Scroll') >= 0 ||
    topLevelType === 'topLayout' ||
    topLevelType === 'topLoomListEvent' ||
    topLevelType.startsWith('topMomentum')
  );
}

function createDispatch(reconciler) {
  return function dispatch(handle, topLevelType, payload, category) {
    const previousPriority = getCurrentUpdatePriority();
    // A deleted node has no state: the raw events still go out and nothing else runs.
    const target = handle != null && handle.stateNode != null ? handle : null;
    const nativeEvent = payload != null && typeof payload === 'object' ? payload : {};
    if (target !== null && ListHost.cellsMounted() && startsInteraction(topLevelType)) {
      catchUp(reconciler, target);
    }
    setCurrentUpdatePriority(CATEGORY_PRIORITY[category] || DefaultEventPriority);
    try {
      reconciler.batchedUpdates(() => dispatchInBatch(target, topLevelType, nativeEvent));
    } finally {
      setCurrentUpdatePriority(previousPriority);
    }
  };
}

module.exports = {createDispatch};
