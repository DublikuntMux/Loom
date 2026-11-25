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
  LoomSnapshot: {
    capture: Snapshot.capture,
    disable: Snapshot.disable,
    isHydrating: Snapshot.isHydrating,
    /** True when this launch's first screen was replayed from a snapshot (read at app start). */
    isReplayed: Snapshot.isReplayed,
  },
};
