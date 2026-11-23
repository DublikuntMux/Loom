/**
 * loomComponent: the body runs once, props arrive as signals, and a parent re-render only writes
 * those signals.
 */
'use strict';

const React = require('react');
const {act, create} = require('react-test-renderer');
const {loomComponent} = require('../LoomComponent');
const {useLoomState} = require('../LoomHooks');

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
      created.push(useLoomState(false)[0]);
      return React.createElement(
        View,
        {title: props$.title},
        React.createElement(Text, null, props$.title),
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
    // The cached element still carries the first render's props: the binding, not a render,
    // updates the host (this environment has no Loom host config).
    expect(root.root.findByType(View).props.title).toBe('first');
    expect(created.length).toBe(1);
    expect(created[0].peek()).toBe(false); // the hook kept its one signal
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
      return React.createElement(Text, null, props$.value);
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
});
