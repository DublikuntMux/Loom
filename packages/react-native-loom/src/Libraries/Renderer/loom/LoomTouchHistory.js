/**
 * The touch history store, the source of PanResponder's `gestureState`. It is
 * updated for every touch event, whether or not there is a responder.
 */
'use strict';

const touchBank = [];
const touchHistory = {
  touchBank,
  numberActiveTouches: 0,
  indexOfSingleActiveTouch: -1,
  mostRecentTimeStamp: 0,
};

function timestampForTouch(touch) {
  return touch.timeStamp || touch.timestamp;
}

function getTouchIdentifier(touch) {
  const identifier = touch.identifier;
  if (identifier == null) {
    throw new Error('Touch object is missing identifier.');
  }
  return identifier;
}

function recordTouchStart(touch) {
  const identifier = getTouchIdentifier(touch);
  const stamp = timestampForTouch(touch);
  let record = touchBank[identifier];
  if (record === undefined || record === null) {
    record = touchBank[identifier] = {};
  }
  record.touchActive = true;
  record.startPageX = record.currentPageX = record.previousPageX = touch.pageX;
  record.startPageY = record.currentPageY = record.previousPageY = touch.pageY;
  record.startTimeStamp = record.currentTimeStamp = record.previousTimeStamp = stamp;
  touchHistory.mostRecentTimeStamp = stamp;
}

function recordTouchMove(touch) {
  const record = touchBank[getTouchIdentifier(touch)];
  if (record) {
    record.touchActive = true;
    record.previousPageX = record.currentPageX;
    record.previousPageY = record.currentPageY;
    record.previousTimeStamp = record.currentTimeStamp;
    record.currentPageX = touch.pageX;
    record.currentPageY = touch.pageY;
    record.currentTimeStamp = timestampForTouch(touch);
    touchHistory.mostRecentTimeStamp = record.currentTimeStamp;
  }
}

function recordTouchEnd(touch) {
  const record = touchBank[getTouchIdentifier(touch)];
  if (record) {
    recordTouchMove(touch);
    record.touchActive = false;
  }
}

let instrumentationCallback = null;

function instrument(callback) {
  instrumentationCallback = callback;
}

function recordTouchTrack(topLevelType, nativeEvent) {
  if (instrumentationCallback !== null) {
    instrumentationCallback(topLevelType, nativeEvent);
  }
  if (topLevelType === 'topTouchMove') {
    nativeEvent.changedTouches.forEach(recordTouchMove);
  } else if (topLevelType === 'topTouchStart') {
    nativeEvent.changedTouches.forEach(recordTouchStart);
    touchHistory.numberActiveTouches = nativeEvent.touches.length;
    if (touchHistory.numberActiveTouches === 1) {
      touchHistory.indexOfSingleActiveTouch = nativeEvent.touches[0].identifier;
    }
  } else if (topLevelType === 'topTouchEnd' || topLevelType === 'topTouchCancel') {
    nativeEvent.changedTouches.forEach(recordTouchEnd);
    touchHistory.numberActiveTouches = nativeEvent.touches.length;
    if (touchHistory.numberActiveTouches === 1) {
      for (let i = 0; i < touchBank.length; i++) {
        const record = touchBank[i];
        if (record != null && record.touchActive) {
          touchHistory.indexOfSingleActiveTouch = i;
          break;
        }
      }
    }
  }
}

module.exports = {touchHistory, recordTouchTrack, instrument};
