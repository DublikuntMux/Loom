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
  bind,
  isSignalsUsed,
} = require('../Renderer/loom/LoomSignals');
const {loomComponent} = require('../Renderer/loom/LoomComponent');
const Snapshot = require('../Renderer/loom/LoomSnapshot');
const {LoomShell} = require('../Renderer/loom/LoomShell');
const {LoomDevOverlay} = require('../Renderer/loom/LoomDevOverlay');

// Development only: the event stream the DevTools panel and the overlay read. Production bundles drop it.
const LoomDevtools = __DEV__ ? require('../Renderer/loom/LoomDevtools') : null;
const {
  useLoomSignal,
  useLoomComputed,
  useLoomEffect,
  useLoomMount,
  useLoomValue,
} = require('../Renderer/loom/LoomHooks');

module.exports = {
  IS_SIGNAL,
  signal,
  computed,
  effect,
  batch,
  untracked,
  isSignal,
  bind,
  isSignalsUsed,
  useLoomSignal,
  useLoomComputed,
  useLoomEffect,
  useLoomMount,
  useLoomValue,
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
