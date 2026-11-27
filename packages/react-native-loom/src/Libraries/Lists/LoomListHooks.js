/**
 * Hooks for recycled React rows (`recycleItems`): the row component instance is reused for another item, so state and
 * effects that belong to one item are tied to its key.
 *
 * @flow strict-local
 * @format
 */

'use strict';

const React = require('react');

export const RowKeyContext: React.Context<?string> = React.createContext<?string>(null);

/** State that belongs to the row's item: it resets to `init` when the row is reused for another key. */
function useRowState<T>(init: T | (() => T)): [T, (T | ((T) => T)) => void] {
  const key = React.useContext(RowKeyContext);
  const [entry, setEntry] = React.useState<{key: ?string, value: T}>(() => ({
    key,
    value: typeof init === 'function' ? (init: any)() : init,
  }));
  let current = entry;
  if (entry.key !== key) {
    current = {key, value: typeof init === 'function' ? (init: any)() : init};
    setEntry(current);
  }
  const set = React.useCallback(
    (update: T | ((T) => T)) => {
      setEntry(previous => ({
        key: previous.key,
        value: typeof update === 'function' ? (update: any)(previous.value) : update,
      }));
    },
    [setEntry],
  );
  return [current.value, set];
}

/** An effect that runs when the row is bound to an item (and when `deps` change), and cleans up when it is unbound. */
function useRowEffect(effect: () => void | (() => void), deps: ?$ReadOnlyArray<mixed>): void {
  const key = React.useContext(RowKeyContext);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  React.useEffect(effect, [key, ...(deps ?? [])]);
}

/** The key the row is bound to. */
function useRowKey(): ?string {
  return React.useContext(RowKeyContext);
}

module.exports = {RowKeyContext, useRowState, useRowEffect, useRowKey};
