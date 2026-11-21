/**
 * Host config hooks that only newer reconcilers call (react-reconciler 0.34 /
 * React 19.3): transition indicators, view transitions, suspensey commit,
 * fragment refs, form reset. An older reconciler never calls the ones it lacks.
 * This is the one place to change them for another React version.
 */
'use strict';

function noop() {}
function returnFalse() {
  return false;
}
function returnNull() {
  return null;
}

const hooks = {
  NotPendingTransition: null,
  HostTransitionContext: {$$typeof: Symbol.for('react.context'), Provider: null, Consumer: null, _currentValue: null, _currentValue2: null, _threadCount: 0},
  resetFormInstance: noop,
  trackSchedulerEvent: noop,
  resolveEventType: returnNull,
  resolveEventTimeStamp: () => -1.1,
  shouldAttemptEagerTransition: returnFalse,
  requestPostPaintCallback: noop,
  maySuspendCommit: returnFalse,
  maySuspendCommitOnUpdate: returnFalse,
  maySuspendCommitInSyncRender: returnFalse,
  preloadInstance: () => true,
  startSuspendingCommit: noop,
  suspendInstance: noop,
  suspendOnActiveViewTransition: noop,
  waitForCommitToBeReady: returnNull,
  getSuspendedCommitReason: returnNull,
  getCurrentGestureOffset: noop,
  createFragmentInstance: returnNull,
  updateFragmentInstanceFiber: noop,
  commitNewChildToFragmentInstance: noop,
  deleteChildFromFragmentInstance: noop,
};

module.exports = {noop, returnFalse, returnNull, hooks};
