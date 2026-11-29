// The arms of the tracking-cost benchmark (screens/trackcost.tsx). Plain JS with no import of Loom, so the compiler's
// `reactive` feature leaves every component here exactly as written: each arm's tracking is hand-written.
const React = require('react');
const {Text, View} = require('react-native');
const Loom = require('react-native/Libraries/Loom');
const Signals = require('react-native/Libraries/Renderer/loom/LoomSignals');

const {useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore} = React;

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

/** The previous tracker: a ref slot plus useSyncExternalStore (a subscribe effect on mount, a check per render). */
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
    t.end ? t.end() : Signals.endTrack(t);
  }
}

function SesRead({tick}) {
  const t = useSesTrack();
  try {
    return React.createElement(Cell, {tick, read: shared.value});
  } finally {
    t.end ? t.end() : Signals.endTrack(t);
  }
}

/** The light tracker the compiler injects now (`__loom.track`): one useReducer slot, no effect. */
function LightNoRead({tick}) {
  const t = Loom.__loom.track();
  try {
    return React.createElement(Cell, {tick});
  } finally {
    t.end();
  }
}

function LightRead({tick}) {
  const t = Loom.__loom.track();
  try {
    return React.createElement(Cell, {tick, read: shared.value});
  } finally {
    t.end();
  }
}

const ARMS = {
  plain: Plain,
  useState: WithState,
  'ses-noread': SesNoRead,
  'light-noread': LightNoRead,
  'ses-read': SesRead,
  'light-read': LightRead,
};

module.exports = {ARMS, commits, shared};
