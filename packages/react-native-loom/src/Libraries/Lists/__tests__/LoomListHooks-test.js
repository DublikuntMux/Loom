/**
 * The row hooks of recycled React rows: state and effects that belong to one item are tied to its key, so a cell reused
 * for another item starts clean (plan 7.3).
 *
 * @format
 */

'use strict';

const React = require('react');
const {act} = require('react');
const TestRenderer = require('react-test-renderer');
const {RowKeyContext, useRowState, useRowEffect, useRowKey} = require('../LoomListHooks');

function render(element) {
  let tree;
  act(() => {
    tree = TestRenderer.create(element);
  });
  return tree;
}

function rerender(tree, element) {
  act(() => {
    tree.update(element);
  });
}

function rowProps(tree) {
  return tree.root.findByType('Row').props;
}

describe('useRowState', () => {
  function Counter() {
    const [count, setCount] = useRowState(() => 0);
    return React.createElement('Row', {count, setCount, rowKey: useRowKey()});
  }

  it('keeps its value while the key stays and resets to init when the key changes', () => {
    const tree = render(
      React.createElement(RowKeyContext.Provider, {value: 'a'}, React.createElement(Counter)),
    );
    expect(rowProps(tree).count).toBe(0);
    expect(rowProps(tree).rowKey).toBe('a');

    act(() => rowProps(tree).setCount(5));
    expect(rowProps(tree).count).toBe(5);

    rerender(tree, React.createElement(RowKeyContext.Provider, {value: 'b'}, React.createElement(Counter)));
    expect(rowProps(tree).rowKey).toBe('b');
    expect(rowProps(tree).count).toBe(0);

    // Back to the first key: the state is the new key's, not the old item's.
    act(() => rowProps(tree).setCount(2));
    rerender(tree, React.createElement(RowKeyContext.Provider, {value: 'c'}, React.createElement(Counter)));
    expect(rowProps(tree).count).toBe(0);
    tree.unmount();
  });
});

describe('useRowEffect', () => {
  function Probe({log, dep}) {
    useRowEffect(() => {
      log.push('run:' + String(dep));
      return () => log.push('cleanup');
    }, [dep]);
    return React.createElement('Row', {});
  }

  it('run, then cleanup before the run of the next key, and again when deps change', () => {
    const log = [];
    const tree = render(
      React.createElement(RowKeyContext.Provider, {value: 'a'}, React.createElement(Probe, {log, dep: 1})),
    );
    expect(log).toEqual(['run:1']);

    rerender(
      tree,
      React.createElement(RowKeyContext.Provider, {value: 'b'}, React.createElement(Probe, {log, dep: 1})),
    );
    expect(log).toEqual(['run:1', 'cleanup', 'run:1']);

    rerender(
      tree,
      React.createElement(RowKeyContext.Provider, {value: 'b'}, React.createElement(Probe, {log, dep: 2})),
    );
    expect(log).toEqual(['run:1', 'cleanup', 'run:1', 'cleanup', 'run:2']);

    // The same key and deps: no extra run.
    rerender(
      tree,
      React.createElement(RowKeyContext.Provider, {value: 'b'}, React.createElement(Probe, {log, dep: 2})),
    );
    expect(log).toEqual(['run:1', 'cleanup', 'run:1', 'cleanup', 'run:2']);

    act(() => tree.unmount());
    expect(log[log.length - 1]).toBe('cleanup');
  });
});

describe('useRowKey', () => {
  function Probe() {
    return React.createElement('Row', {rowKey: useRowKey()});
  }

  it('reports the key the cell is bound to', () => {
    const tree = render(
      React.createElement(RowKeyContext.Provider, {value: 'chat:42'}, React.createElement(Probe)),
    );
    expect(rowProps(tree).rowKey).toBe('chat:42');
    tree.unmount();
  });
});
