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

const {useContext, useDebugValue, useEffect, useMemo, useRef, useSyncExternalStore} = React;

// LoomList cells (Lists/LoomListBind.js): inside a cell, a signal belongs to the item the cell shows.
let ListBind = null;
function listBind() {
  if (ListBind === null) {
    ListBind = require('../../Lists/LoomListBind');
  }
  return ListBind;
}

/**
 * The cell this component renders in and this hook's site in it: inside a LoomList cell, with the call site id the
 * Babel plugin injects (`loomId`). The occurrence is fixed at mount, so every cell of a type (and every render) gives
 * the same id. `cellScope`: the signal belongs to the cell (`scope: 'cell'`), reset when it shows another item.
 */
function useItemSite(options, ref) {
  const cell = useContext(listBind().ItemScope);
  if (cell == null || options == null || options.loomId === undefined) {
    return null;
  }
  if (ref.current === null || ref.current.site === undefined) {
    ref.current = {site: cell.siteFor(options.loomId)};
  }
  return {cell, site: ref.current.site, cellScope: options.scope === 'cell'};
}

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
  const scope = useItemSite(options, ref);
  if (scope !== null) {
    // Per item: the item's signal, whichever cell shows it (`options.loomInit` is the initial value as a program). Per
    // cell with `scope: 'cell'`: the cell's own, starting over when it shows another item.
    const value = typeof initial === 'function' ? initial() : initial;
    const sig = scope.cellScope
      ? listBind().cellSignal(scope.cell, scope.site, value, options.loomInit)
      : listBind().itemSignal(scope.cell, scope.site, value, options.loomInit);
    if (__DEV__) {
      useDebugValue(sig, debugValue); // eslint-disable-line react-hooks/rules-of-hooks
    }
    return sig;
  }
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
  const scope = useItemSite(options, ref);
  if (scope !== null) {
    // Per item; native evaluates `options.loomProgram`, the compiler's translation of `fn`.
    const sig = listBind().itemComputed(scope.cell, scope.site, fn, options.loomProgram);
    if (__DEV__) {
      useDebugValue(sig, debugValue); // eslint-disable-line react-hooks/rules-of-hooks
    }
    return sig;
  }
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
