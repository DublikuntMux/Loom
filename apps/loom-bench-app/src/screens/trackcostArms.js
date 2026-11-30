// The arms of the tracking-cost benchmark (screens/trackcost.tsx). Plain JS with no import of Loom, so the compiler's
// `reactive` feature leaves every component here exactly as written: each arm's tracking is hand-written.
const React = require('react');
const {Text, View} = require('react-native');
const Signals = require('react-native/Libraries/Renderer/loom/LoomSignals');

const {useEffect, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore} = React;

const commits = {last: 0};
const shared = Signals.signal(0);

function Cell({tick, read}) {
  useLayoutEffect(() => {
    commits.last = performance.now();
  });
  return React.createElement(View, {style: {height: 2}}, React.createElement(Text, null, String(tick) + (read === undefined ? '' : String(read))));
}

/** No hook: what a component costs without tracking. */
function Plain({tick}) {
  return React.createElement(Cell, {tick});
}

/** One useState slot: the baseline every React component with state pays. */
function WithState({tick}) {
  const [value] = useState(0);
  return React.createElement(Cell, {tick: tick + value});
}

/** The shipped tracker: a ref slot plus useSyncExternalStore (a subscribe effect on mount, a check per render). */
function useSesTrack() {
  const ref = useRef(null);
  if (ref.current === null) {
    const tracker = Signals.renderTracker();
    tracker.subscribe = notify => {
      tracker.notify = notify;
      return () => Signals.stopTrack(tracker);
    };
    tracker.getVersion = () => tracker.version;
    ref.current = tracker;
  }
  const tracker = ref.current;
  useSyncExternalStore(tracker.subscribe, tracker.getVersion);
  Signals.beginTrack(tracker);
  return tracker;
}

function SesNoRead({tick}) {
  const t = useSesTrack();
  try {
    return React.createElement(Cell, {tick});
  } finally {
    Signals.endTrack(t);
  }
}

function SesRead({tick}) {
  const t = useSesTrack();
  try {
    return React.createElement(Cell, {tick, read: shared.value});
  } finally {
    Signals.endTrack(t);
  }
}

/** The light tracker: one useReducer slot, no effect (unlinked only when next notified). */
function useLightTrack() {
  const [state, rerender] = useReducer(trackerBump, undefined, createTracker);
  const t = state.tracker;
  t.notify = rerender;
  Signals.beginTrack(t);
  return t;
}

function LightNoRead({tick}) {
  const t = useLightTrack();
  try {
    return React.createElement(Cell, {tick});
  } finally {
    Signals.endTrack(t);
  }
}

function LightRead({tick}) {
  const t = useLightTrack();
  try {
    return React.createElement(Cell, {tick, read: shared.value});
  } finally {
    Signals.endTrack(t);
  }
}

/**
 * useReducer for the tracker and the re-render, one mount effect for the lifecycle: unlinked at unmount, and StrictMode's
 * remount renders again to record its reads. `check`: a layout effect after every commit re-renders synchronously, before
 * paint, if a value the render read changed in between (the tearing check useSyncExternalStore does before commit).
 */
function trackerBump(state) {
  return {tracker: state.tracker, n: state.n + 1};
}
function createTracker() {
  return {tracker: Signals.renderTracker(), n: 0};
}
function useEffectTrack(check) {
  const [state, rerender] = useReducer(trackerBump, undefined, createTracker);
  const t = state.tracker;
  t.notify = rerender;
  useEffect(() => {
    if (t.unlinked === true) {
      t.unlinked = false;
      rerender();
    }
    return () => {
      Signals.stopTrack(t);
      t.unlinked = true;
    };
  }, []);
  if (check) {
    const seen = t.version;
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useLayoutEffect(() => {
      if (t.version !== seen) {
        rerender();
      }
    });
  }
  Signals.beginTrack(t);
  return t;
}

function effectArm(check, read) {
  return function EffectArm({tick}) {
    const t = useEffectTrack(check);
    try {
      return React.createElement(Cell, read ? {tick, read: shared.value} : {tick});
    } finally {
      Signals.endTrack(t);
    }
  };
}

const ARMS = {
  plain: Plain,
  useState: WithState,
  'ses-noread': SesNoRead,
  'effect-noread': effectArm(false, false),
  'effectcheck-noread': effectArm(true, false),
  'light-noread': LightNoRead,
  'ses-read': SesRead,
  'effect-read': effectArm(false, true),
  'effectcheck-read': effectArm(true, true),
  'light-read': LightRead,
};

module.exports = {ARMS, commits, shared};
