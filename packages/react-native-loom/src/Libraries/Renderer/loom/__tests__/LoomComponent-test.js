/**
 * loomComponent: the body runs once, props arrive as signals, and a parent re-render only writes
 * those signals.
 */
'use strict';

const React = require('react');
const {act, create} = require('react-test-renderer');
const {loomComponent} = require('../LoomComponent');
const {signal} = require('../LoomSignals');
const {useLoomSignal, useLoomTrack} = require('../LoomHooks');

const Text = 'LoomTestText';
const View = 'LoomTestView';

describe('loomComponent', () => {
  it('runs the body once however often the parent renders', () => {
    let runs = 0;
    let captured = null;
    const created = [];
    const Row = loomComponent(function Row(props$) {
      runs++;
      captured = props$;
      created.push(useLoomSignal(false));
      return React.createElement(
        View,
        {title: props$.title},
        React.createElement(Text, null, String(props$.title.peek())),
      );
    });

    function Parent({title}) {
      return React.createElement(Row, {title});
    }

    let root;
    act(() => {
      root = create(React.createElement(Parent, {title: 'first'}));
    });
    expect(runs).toBe(1);
    const props$ = captured;

    act(() => {
      root.update(React.createElement(Parent, {title: 'second'}));
    });
    expect(runs).toBe(1);
    // The same props object, updated by a signal write.
    expect(captured).toBe(props$);
    expect(props$.title.peek()).toBe('second');
    // `Inner` bailed out, so the element was not re-created: the host keeps the same signal prop
    // and the binding (this environment has no Loom host config) is what updates it.
    expect(root.root.findByType(View).props.title).toBe(props$.title);
    expect(created.length).toBe(1);
    expect(created[0].peek()).toBe(false); // the hook kept its one signal
  });

  it('runs the body again, without a hook error, when a hook inside it re-renders', () => {
    const outer = signal(0);
    let runs = 0;
    const Row = loomComponent(function Row() {
      runs++;
      const tracker = useLoomTrack('Row', 'test'); // the compiler's form of a body read
      try {
        return React.createElement(Text, null, String(outer.value));
      } finally {
        tracker.end();
      }
    });
    act(() => {
      create(React.createElement(Row));
    });
    expect(runs).toBe(1);
    act(() => {
      outer.value = 1;
    });
    // No cached element: the body re-runs with all of its hooks, as any component does.
    expect(runs).toBe(2);
  });

  it('sets a dropped prop signal to undefined', () => {
    let captured = null;
    const Row = loomComponent(function Row(props$) {
      captured = props$;
      return React.createElement(View, null);
    });
    let root;
    act(() => {
      root = create(React.createElement(Row, {a: 1, b: 2}));
    });
    act(() => {
      root.update(React.createElement(Row, {a: 3}));
    });
    expect(captured.a.peek()).toBe(3);
    expect(captured.b.peek()).toBeUndefined();
  });

  it('creates a signal for a prop key first seen on a later render', () => {
    let captured = null;
    const Row = loomComponent(function Row(props$) {
      captured = props$;
      return React.createElement(View, null);
    });
    let root;
    act(() => {
      root = create(React.createElement(Row, {a: 1}));
    });
    act(() => {
      root.update(React.createElement(Row, {a: 2, b: 3}));
    });
    expect(captured.a.peek()).toBe(2);
    expect(captured.b.peek()).toBe(3);
  });

  it('keeps the same props signal objects across renders', () => {
    const seen = [];
    const Row = loomComponent(function Row(props$) {
      seen.push(props$.value);
      return React.createElement(Text, null, String(props$.value.peek()));
    });
    let root;
    act(() => {
      root = create(React.createElement(Row, {value: 'a'}));
    });
    act(() => {
      root.update(React.createElement(Row, {value: 'b'}));
    });
    expect(seen.length).toBe(1);
    expect(seen[0].peek()).toBe('b');
  });

  it('notes in development that its body ran again because of React state, and only then', () => {
    const Devtools = require('../LoomDevtools');
    let setCount = null;
    const Counter = loomComponent(function Counter(props$) {
      const [count, set] = React.useState(0);
      setCount = set;
      return React.createElement(Text, null, String(props$.label.peek()) + count);
    });
    let root;
    act(() => {
      root = create(React.createElement(Counter, {label: 'a'}));
    });
    act(() => {
      root.update(React.createElement(Counter, {label: 'b'})); // a parent render: the body does not run
    });
    expect(Devtools.getEvents().filter(e => e.type === 'component:rerun' && e.component === 'Counter')).toHaveLength(0);
    act(() => {
      setCount(1); // React state: the body runs again
    });
    const events = Devtools.getEvents().filter(e => e.type === 'component:rerun' && e.component === 'Counter');
    expect(events).toHaveLength(1);
    expect(events[0].component).toBe('Counter');
  });
});
