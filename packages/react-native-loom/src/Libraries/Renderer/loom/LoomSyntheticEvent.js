/**
 * The synthetic event: one class, not pooled. `persist` only makes `isPersistent()` true.
 */
'use strict';

function currentTimeStamp() {
  return typeof performance === 'object' && performance !== null && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function SyntheticEvent(dispatchConfig, targetInst, nativeEvent, nativeEventTarget) {
  this.dispatchConfig = dispatchConfig;
  this._targetInst = targetInst;
  this.nativeEvent = nativeEvent;
  this.type = nativeEvent.type;
  this.target = nativeEventTarget;
  this.currentTarget = null;
  this.eventPhase = nativeEvent.eventPhase;
  this.bubbles = nativeEvent.bubbles;
  this.cancelable = nativeEvent.cancelable;
  this.timeStamp = nativeEvent.timeStamp || nativeEvent.timestamp || currentTimeStamp();
  this.defaultPrevented = nativeEvent.defaultPrevented;
  this.isTrusted = nativeEvent.isTrusted;
  this.touchHistory = null; // set on responder events
  this._defaultPrevented = nativeEvent.defaultPrevented != null ? !!nativeEvent.defaultPrevented : nativeEvent.returnValue === false;
  this._propagationStopped = false;
  this._listeners = null; // listeners and instances collected for this event
  this._instances = null;
}

SyntheticEvent.prototype.preventDefault = function preventDefault() {
  this.defaultPrevented = true;
  const event = this.nativeEvent;
  if (event) {
    if (event.preventDefault) {
      event.preventDefault();
    } else if (typeof event.returnValue !== 'unknown') {
      event.returnValue = false;
    }
    this._defaultPrevented = true;
  }
};

SyntheticEvent.prototype.stopPropagation = function stopPropagation() {
  const event = this.nativeEvent;
  if (event) {
    if (event.stopPropagation) {
      event.stopPropagation();
    } else if (typeof event.cancelBubble !== 'unknown') {
      event.cancelBubble = true;
    }
    this._propagationStopped = true;
  }
};

function returnTrue() {
  return true;
}

SyntheticEvent.prototype.persist = function persist() {
  this.isPersistent = returnTrue;
};

SyntheticEvent.prototype.isPersistent = function isPersistent() {
  return false;
};

SyntheticEvent.prototype.isDefaultPrevented = function isDefaultPrevented() {
  return this._defaultPrevented;
};

SyntheticEvent.prototype.isPropagationStopped = function isPropagationStopped() {
  return this._propagationStopped;
};

module.exports = SyntheticEvent;
