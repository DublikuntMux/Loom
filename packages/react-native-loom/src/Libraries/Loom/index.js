/**
 * The public Loom API for apps on the Loom JS renderer.
 *
 *   import {useLoomSignal, signal} from 'react-native/Libraries/Loom';
 *
 * Everything here lives in the renderer's own modules, so an app and the renderer share one signal graph.
 */
'use strict';

const {
  IS_SIGNAL,
  signal,
  computed,
  effect,
  batch,
  untracked,
  isSignal,
  isSignalsUsed,
  derive,
  read,
  noteCompiled,
} = require('../Renderer/loom/LoomSignals');
const {createStore, isStore, snapshot, setKey, deleteKey} = require('../Renderer/loom/LoomStore');
const {loomComponent} = require('../Renderer/loom/LoomComponent');
const Snapshot = require('../Renderer/loom/LoomSnapshot');
const {LoomShell} = require('../Renderer/loom/LoomShell');
const {LoomDevOverlay} = require('../Renderer/loom/LoomDevOverlay');

// Development only: the event stream the DevTools panel and the overlay read. Production bundles drop it.
const LoomDevtools = __DEV__ ? require('../Renderer/loom/LoomDevtools') : null;
const {
  useLoomSignal,
  useLoomState,
  useLoomComputed,
  useLoomEffect,
  useLoomLayoutEffect,
  useLoomMount,
  useLoomStore,
  useLoomTrack,
} = require('../Renderer/loom/LoomHooks');

/**
 * What code compiled by react-native-loom/babel (the `reactive` feature) calls. Not an API for apps: the compiler
 * writes these calls, and their shape may change with it.
 */
const __loom = {
  derive,
  read,
  snapshot,
  track: useLoomTrack,
  report: (file, entries) => {
    if (__DEV__) {
      noteCompiled(entries);
      LoomDevtools.reactiveCompiled(file, entries);
    }
  },
};

module.exports = {
  IS_SIGNAL,
  signal,
  computed,
  effect,
  batch,
  untracked,
  isSignal,
  isSignalsUsed,
  createStore,
  isStore,
  snapshot,
  setKey,
  deleteKey,
  useLoomSignal,
  useLoomState,
  useLoomComputed,
  useLoomEffect,
  useLoomLayoutEffect,
  useLoomMount,
  useLoomStore,
  __loom,
  loomComponent,
  LoomShell,
  LoomDevOverlay,
  LoomDevtools,
  LoomSnapshot: {
    capture: Snapshot.capture,
    disable: Snapshot.disable,
    clearAll: Snapshot.clearAll,
    setVariant: Snapshot.setVariant,
    invalidate: Snapshot.invalidate,
    status: Snapshot.status,
    isHydrating: Snapshot.isHydrating,
    /** True when this launch's first screen was replayed from a snapshot (read at app start). */
    isReplayed: Snapshot.isReplayed,
  },
};
