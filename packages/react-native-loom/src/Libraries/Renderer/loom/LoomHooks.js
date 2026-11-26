/**
 * The Loom hooks: React's binding to the signal core (LoomSignals.js). Every hook keeps its
 * identity stable, so a component may call them unconditionally like any other hook.
 *
 * A signal never schedules a render by itself. `useLoomSignal` is the component's writable state and
 * never re-renders it: pass the signal to a View or Text (`<Text>{count}</Text>`, `opacity={fade}`) and
 * the binding updates the host. `useLoomValue(sig)` is the one hook that makes a component re-render
 * for a signal.
 */
'use strict';

const React = require('react');
const {signal, computed, effect, observerCount, setRenderProbe, callSite} = require('./LoomSignals');

const {useDebugValue, useEffect, useMemo, useRef, useSyncExternalStore} = React;

// Development only (LoomDevtools.js); production bundles drop the require.
const Devtools = __DEV__ ? require('./LoomDevtools') : null;

if (__DEV__) {
  // While a component renders, React's `H` is a real hooks dispatcher. Outside a component it is null,
  // or the "context only" dispatcher whose every hook is the same throwing function (so two different
  // hooks being one function means no component is rendering).
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  setRenderProbe(() => {
    const dispatcher = internals != null ? internals.H : null;
    return dispatcher != null && dispatcher.useState !== dispatcher.useReducer;
  });
}

function debugValue(sig) {
  return {value: sig.peek(), bindings: observerCount(sig)};
}

/**
 * A writable signal owned by this component: created on the first render and kept for its lifetime.
 * Read and write `.value`; `.peek()` reads without tracking. Writing never re-renders the component.
 * `options.native` lets a binding skip the JS commit (LoomSignalTable); `options.name` names it in
 * devtools.
 */
function useLoomSignal(initial, options) {
  const ref = useRef(null);
  if (ref.current === null) {
    ref.current = signal(typeof initial === 'function' ? initial() : initial, options);
  }
  if (__DEV__) {
    useDebugValue(ref.current, debugValue); // eslint-disable-line react-hooks/rules-of-hooks
  }
  return ref.current;
}

/** A computed value created once; `fn` reads through a ref so it always sees the latest closure. */
function useLoomComputed(fn, options) {
  const ref = useRef(null);
  const latest = useRef(fn);
  latest.current = fn;
  if (ref.current === null) {
    ref.current = computed(() => latest.current(), options);
  }
  if (__DEV__) {
    useDebugValue(ref.current, debugValue); // eslint-disable-line react-hooks/rules-of-hooks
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
  if (__DEV__) {
    return useLoomValueDev(sig);
  }
  return useSyncExternalStore(sig.subscribe, sig.peek);
}

/** The development form: the same subscription, plus an event when the signal makes this component render. */
function useLoomValueDev(sig) {
  const site = useRef(null);
  if (site.current === null) {
    site.current = callSite();
  }
  const subscribe = useMemo(
    () => listener =>
      sig.subscribe(value => {
        Devtools.valueRendered(sig, site.current);
        listener(value);
      }),
    [sig],
  );
  const value = useSyncExternalStore(subscribe, sig.peek);
  useDebugValue(sig, debugValue);
  return value;
}

module.exports = {
  useLoomSignal,
  useLoomComputed,
  useLoomEffect,
  useLoomMount,
  useLoomValue,
};
