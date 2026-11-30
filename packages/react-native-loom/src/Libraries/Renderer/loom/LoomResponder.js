/**
 * The responder system: negotiation, grant / terminate / release, and the
 * `setIsJSResponder` calls to native. `extractResponderEvents` runs the
 * `*ShouldSetResponder` listeners and the grant now and returns the other
 * responder events for the caller to run, as Fabric's responder plugin does.
 */
'use strict';

const SyntheticEvent = require('./LoomSyntheticEvent');
const {touchHistory, recordTouchTrack} = require('./LoomTouchHistory');
const {hostParent, eventPath, collectTwoPhase, collectDirect, executeDirectDispatch} = require('./LoomEventUtils');
const {UIManager} = require('./LoomRNContract');

function phased(name) {
  return {phasedRegistrationNames: {bubbled: `on${name}`, captured: `on${name}Capture`}};
}

function direct(name) {
  return {registrationName: `on${name}`};
}

const startShouldSetResponder = phased('StartShouldSetResponder');
const scrollShouldSetResponder = phased('ScrollShouldSetResponder');
const selectionChangeShouldSetResponder = phased('SelectionChangeShouldSetResponder');
const moveShouldSetResponder = phased('MoveShouldSetResponder');
const responderStart = direct('ResponderStart');
const responderMove = direct('ResponderMove');
const responderEnd = direct('ResponderEnd');
const responderRelease = direct('ResponderRelease');
const responderTerminationRequest = direct('ResponderTerminationRequest');
const responderGrant = direct('ResponderGrant');
const responderReject = direct('ResponderReject');
const responderTerminate = direct('ResponderTerminate');

let responderInst = null;
let trackedTouchCount = 0;

function getResponder() {
  return responderInst;
}

/** `blockNativeResponder` goes to both calls, the new grant's value, as in Fabric. */
function changeResponder(next, blockNativeResponder) {
  const previous = responderInst;
  responderInst = next;
  const block = blockNativeResponder || false;
  if (previous && previous.stateNode) {
    UIManager.setIsJSResponder(previous.stateNode.node, false, block);
  }
  if (next && next.stateNode) {
    UIManager.setIsJSResponder(next.stateNode.node, true, block);
  }
}

function createEvent(config, fiber, nativeEvent, nativeEventTarget) {
  const event = new SyntheticEvent(config, fiber, nativeEvent, nativeEventTarget);
  event.touchHistory = touchHistory;
  return event;
}

/** An event that goes to one fiber's direct listener. */
function createDirectEvent(config, fiber, nativeEvent, nativeEventTarget) {
  const event = createEvent(config, fiber, nativeEvent, nativeEventTarget);
  collectDirect(event);
  return event;
}

function depthOf(fiber) {
  let depth = 0;
  for (let current = fiber; current; current = hostParent(current)) {
    depth++;
  }
  return depth;
}

/** The lowest host ancestor two fibers share, or null. */
function commonAncestor(a, b) {
  let depthA = depthOf(a);
  let depthB = depthOf(b);
  while (depthA - depthB > 0) {
    a = hostParent(a);
    depthA--;
  }
  while (depthB - depthA > 0) {
    b = hostParent(b);
    depthB--;
  }
  while (depthA--) {
    if (a === b || a === b.alternate) {
      return a;
    }
    a = hostParent(a);
    b = hostParent(b);
  }
  return null;
}

/** The first `*ShouldSetResponder` listener that returns true, and its fiber. */
function findWantedResponder(event) {
  const listeners = event._listeners;
  if (listeners !== null) {
    for (let i = 0; i < listeners.length && !event._propagationStopped; i++) {
      if (listeners[i](event, event._instances[i])) {
        return event._instances[i];
      }
    }
  }
  return null;
}

function shouldSetConfigFor(topLevelType) {
  if (topLevelType === 'topTouchStart') {
    return startShouldSetResponder;
  }
  if (topLevelType === 'topTouchMove') {
    return moveShouldSetResponder;
  }
  return topLevelType === 'topSelectionChange' ? selectionChangeShouldSetResponder : scrollShouldSetResponder;
}

/** Negotiates a new responder for this event; events to run later are pushed to `queue`. */
function negotiate(topLevelType, targetInst, nativeEvent, nativeEventTarget, queue) {
  const ancestor = responderInst ? commonAncestor(responderInst, targetInst) : targetInst;
  const event = createEvent(shouldSetConfigFor(topLevelType), ancestor, nativeEvent, nativeEventTarget);
  // When the responder itself is the common ancestor, it is asked only about its ancestors.
  collectTwoPhase(event, eventPath(ancestor === responderInst ? (ancestor ? hostParent(ancestor) : null) : ancestor), false);
  const wanted = findWantedResponder(event);
  event._listeners = null;
  event._instances = null;
  if (wanted === null || wanted === responderInst) {
    return;
  }
  const grant = createDirectEvent(responderGrant, wanted, nativeEvent, nativeEventTarget);
  const blockNativeResponder = executeDirectDispatch(grant) === true;
  if (responderInst) {
    const request = createDirectEvent(responderTerminationRequest, responderInst, nativeEvent, nativeEventTarget);
    const mayTerminate = request._listeners === null || executeDirectDispatch(request);
    if (mayTerminate) {
      queue.push(createDirectEvent(responderTerminate, responderInst, nativeEvent, nativeEventTarget));
      changeResponder(wanted, blockNativeResponder);
    } else {
      queue.push(createDirectEvent(responderReject, wanted, nativeEvent, nativeEventTarget));
    }
  } else {
    changeResponder(wanted, blockNativeResponder);
  }
}

/** Responder events for one native event, in the order they run. */
function extractResponderEvents(topLevelType, targetInst, nativeEvent, nativeEventTarget, queue) {
  const isStart = topLevelType === 'topTouchStart';
  const isMove = topLevelType === 'topTouchMove';
  const isEnd = topLevelType === 'topTouchEnd';
  const isCancel = topLevelType === 'topTouchCancel';
  if (isStart) {
    trackedTouchCount += 1;
  } else if (isEnd || isCancel) {
    if (trackedTouchCount >= 0) {
      trackedTouchCount -= 1;
    } else {
      return;
    }
  }
  recordTouchTrack(topLevelType, nativeEvent);
  if (
    targetInst &&
    ((topLevelType === 'topScroll' && !nativeEvent.responderIgnoreScroll) ||
      (trackedTouchCount > 0 && topLevelType === 'topSelectionChange') ||
      isStart ||
      isMove)
  ) {
    negotiate(topLevelType, targetInst, nativeEvent, nativeEventTarget, queue);
  }
  if (!responderInst) {
    return;
  }
  const config = isStart ? responderStart : isMove ? responderMove : isEnd || isCancel ? responderEnd : null;
  if (config !== null) {
    queue.push(createDirectEvent(config, responderInst, nativeEvent, nativeEventTarget));
  }
  // Touch targets are native tags, never fibers, so no remaining touch can belong to the
  // responder: a touch end always releases it, as in Fabric.
  if (isCancel || isEnd) {
    queue.push(createDirectEvent(isCancel ? responderTerminate : responderRelease, responderInst, nativeEvent, nativeEventTarget));
    changeResponder(null);
  }
}

module.exports = {extractResponderEvents, getResponder};
