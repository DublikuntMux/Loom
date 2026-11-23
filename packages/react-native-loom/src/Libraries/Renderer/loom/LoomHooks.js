/**
 * The Loom hooks: React's binding to the signal core (LoomSignals.js). Every hook keeps its
 * identity stable, so a component may call them unconditionally like any other hook.
 *
 * A component does not re-render for a signal it only displays: `<Text>{sig}</Text>` or
 * `opacity={sig}` reach the host through the bindings (LoomBind.js). It re-renders only when its
 * render body (or an event handler) reads `.value` and the value it read changes — the
 * `useLoomState` owner rule, which is conservative by construction: never a stale screen, at
 * worst one render that was not needed.
 */
'use strict';

const React = require('react');
const {signal, computed, effect, setUntrackedRead} = require('./LoomSignals');

const {useContext, useEffect, useReducer, useRef, useSyncExternalStore} = React;

function scheduleMicrotask(fn) {
  if (typeof queueMicrotask === 'function') {
    queueMicrotask(fn);
  } else {
    Promise.resolve().then(fn);
  }
}

/** A signal owned by the component, created on its first render and kept for its lifetime. */
function useLoomSignal(initial) {
  const ref = useRef(null);
  if (ref.current === null) {
    ref.current = signal(initial);
  }
  return ref.current;
}

/**
 * `[signal, set]`. Display-only use of the signal updates the host without a render; a render-body
 * read makes `set` re-render this component (the owner rule). `set` accepts a value or an updater.
 */
function useLoomState(initial) {
  const ref = useRef(null);
  const [, forceUpdate] = useReducer(count => count + 1, 0);
  if (ref.current === null) {
    const owner = {
      signal: signal(typeof initial === 'function' ? initial() : initial),
      forceUpdate: null,
      set: null,
      readInRender: false,
      rendering: false,
      renderingCheck: false,
    };
    // A read of `.value` outside any observer is this component looking at its own state.
    setUntrackedRead(owner.signal, () => {
      owner.readInRender = true;
    });
    owner.set = next => {
      if (__DEV__ && owner.rendering === true) {
        console.error(
          'Loom: the useLoomState setter was called during render. Move the update to an event handler or an effect.',
        );
      }
      owner.signal.value = typeof next === 'function' ? next(owner.signal.peek()) : next;
      if (owner.readInRender === true) {
        owner.forceUpdate();
      }
    };
    ref.current = owner;
  }
  const owner = ref.current;
  owner.forceUpdate = forceUpdate;
  // Every render starts with "this component has not read its state yet"; `set` only forces a
  // render when the render body (or a handler) did read it.
  owner.readInRender = false;
  if (__DEV__) {
    owner.rendering = true;
    if (owner.renderingCheck === false) {
      owner.renderingCheck = true;
      scheduleMicrotask(() => {
        owner.rendering = false;
        owner.renderingCheck = false;
      });
    }
  }
  return [owner.signal, owner.set];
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

/** `useContext`, named for the compiler. */
function useLoomContext(context) {
  return useContext(context);
}

/** `useRef`, named for the compiler. */
function useLoomRef(initial) {
  return useRef(initial);
}

module.exports = {
  useLoomSignal,
  useLoomState,
  useLoomComputed,
  useLoomEffect,
  useLoomMount,
  useLoomValue,
  useLoomContext,
  useLoomRef,
};
