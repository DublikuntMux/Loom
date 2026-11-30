/**
 * Event paths, listener lookup and listener execution, shared by the bridge
 * events and the responder system.
 */
'use strict';

const {getPublicInstance} = require('./LoomHostConfig');

const HOST_COMPONENT = 5;

// The first error a listener throws in a dispatch batch; the batch rethrows it.
let hasError = false;
let caughtError = null;

function hostParent(fiber) {
  let parent = fiber.return;
  while (parent !== null && parent.tag !== HOST_COMPONENT) {
    parent = parent.return;
  }
  return parent;
}

/** The target, then each host-component ancestor up to the root, through portals. */
function eventPath(handle) {
  const path = [];
  for (let fiber = handle; fiber !== null; fiber = hostParent(fiber)) {
    path.push(fiber);
  }
  return path;
}

/** The listener `registrationName` of a host fiber's committed props, or null. */
function getListener(fiber, registrationName) {
  const instance = fiber.stateNode;
  if (instance === null) {
    return null;
  }
  const props = instance.currentProps;
  if (props === null || props === undefined) {
    return null;
  }
  const listener = props[registrationName];
  if (listener && typeof listener !== 'function') {
    throw new Error(`Expected \`${registrationName}\` listener to be a function, instead got a value of \`${typeof listener}\` type.`);
  }
  return listener || null;
}

function addListener(event, listener, fiber) {
  if (event._listeners === null) {
    event._listeners = [listener];
    event._instances = [fiber];
  } else {
    event._listeners.push(listener);
    event._instances.push(fiber);
  }
}

/** Capture runs from the root to the target, bubble from the target to the root (or the target only). */
function collectTwoPhase(event, path, skipBubbling) {
  const names = event.dispatchConfig.phasedRegistrationNames;
  for (let i = path.length - 1; i >= 0; i--) {
    const listener = getListener(path[i], names.captured);
    if (listener !== null) {
      addListener(event, listener, path[i]);
    }
  }
  const bubbleEnd = skipBubbling && path.length > 0 ? 1 : path.length;
  for (let i = 0; i < bubbleEnd; i++) {
    const listener = getListener(path[i], names.bubbled);
    if (listener !== null) {
      addListener(event, listener, path[i]);
    }
  }
}

function collectDirect(event) {
  const target = event._targetInst;
  if (target !== null && event.dispatchConfig.registrationName) {
    const listener = getListener(target, event.dispatchConfig.registrationName);
    if (listener !== null) {
      addListener(event, listener, target);
    }
  }
}

function currentTargetOf(fiber) {
  const instance = getPublicInstance(fiber.stateNode);
  if (instance == null) {
    throw new Error('Could not find host instance from fiber');
  }
  return instance;
}

function executeDispatch(event, listener, fiber) {
  event.currentTarget = currentTargetOf(fiber);
  const previous = global.event;
  global.event = event;
  try {
    listener(event);
  } catch (error) {
    if (!hasError) {
      hasError = true;
      caughtError = error;
    }
  }
  global.event = previous;
  event.currentTarget = null;
}

function executeDispatches(event) {
  const listeners = event._listeners;
  if (listeners !== null) {
    for (let i = 0; i < listeners.length && !event._propagationStopped; i++) {
      executeDispatch(event, listeners[i], event._instances[i]);
    }
    event._listeners = null;
    event._instances = null;
  }
}

/** Runs the one listener now and returns what it returned. Errors propagate. */
function executeDirectDispatch(event) {
  const listener = event._listeners !== null ? event._listeners[0] : null;
  event.currentTarget = listener !== null ? currentTargetOf(event._instances[0]) : null;
  const result = listener !== null ? listener(event) : null;
  event.currentTarget = null;
  event._listeners = null;
  event._instances = null;
  return result;
}

function rethrowCaughtError() {
  if (hasError) {
    const error = caughtError;
    hasError = false;
    caughtError = null;
    throw error;
  }
}

module.exports = {
  hostParent,
  eventPath,
  getListener,
  collectTwoPhase,
  collectDirect,
  executeDispatches,
  executeDirectDispatch,
  rethrowCaughtError,
};
