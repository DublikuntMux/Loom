/**
 * The Loom hooks: React's binding to the signal core (LoomSignals.js). Every hook keeps its
 * identity stable, so a component may call them unconditionally like any other hook.
 *
 * A signal never schedules a render by itself. `useLoomState` is the component's writable state and
 * never re-renders it: display it (`<Text>{sig}</Text>`, `opacity={sig}`) and the binding updates
 * the host. `useLoomValue(sig)` is the one hook that makes a component re-render for a signal, and
 * the Babel plugin hoists exactly that call for the values a render body really uses.
 */
'use strict';

const React = require('react');
const {signal, computed, effect, readonly} = require('./LoomSignals');

const {useEffect, useRef, useSyncExternalStore} = React;

/**
 * `[sig, set]`: this component's state, created on its first render and kept for its lifetime.
 * `sig` is read-only; `set` accepts a value or an updater. Neither ever re-renders the component:
 * use `useLoomValue(sig)` where the render body needs the changing value.
 */
function useLoomState(initial, options) {
  const ref = useRef(null);
  if (ref.current === null) {
    // `options.native` lets a paint-only binding skip the commit (LoomSignalTable).
    const source = signal(typeof initial === 'function' ? initial() : initial, options);
    const entry = {source, view: readonly(source), set: null};
    entry.set = next => {
      source.value = typeof next === 'function' ? next(source.peek()) : next;
    };
    ref.current = entry;
  }
  return [ref.current.view, ref.current.set];
}

/** A computed value created once; `fn` reads through a ref so it always sees the latest closure. */
function useLoomComputed(fn) {
  const ref = useRef(null);
  const latest = useRef(fn);
  latest.current = fn;
  if (ref.current === null) {
    ref.current = computed(() => latest.current());
  }
  return ref.current;
}

/**
 * An effect with no dependency array: it runs after commit and re-runs whenever a signal it read
 * changes. Created once, disposed on unmount (and recreated by StrictMode's second mount).
 */
function useLoomEffect(fn) {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    return effect(() => latest.current());
  }, []);
}

/** `useEffect(fn, [])`: runs once after the first commit; a cleanup `fn` returns runs on unmount. */
function useLoomMount(fn) {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    return latest.current();
  }, []);
}

/** Subscribes this component to `sig`: re-renders when it changes, returns its current value. */
function useLoomValue(sig) {
  return useSyncExternalStore(sig.subscribe, sig.peek);
}

module.exports = {
  useLoomState,
  useLoomComputed,
  useLoomEffect,
  useLoomMount,
  useLoomValue,
};
