/**
 * The public Loom API for apps on the Loom JS renderer.
 *
 *   import {useLoomState, signal} from 'react-native/Libraries/Loom';
 *
 * The Babel plugin (`babel-plugin-loom-signals`) rewrites `useState` to `useLoomState` and adds
 * this import itself for files that opt in with `"use loom"`. Everything here lives in the
 * renderer's own modules, so an app and the renderer share one signal graph.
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
} = require('../Renderer/loom/LoomSignals');
const {loomComponent} = require('../Renderer/loom/LoomComponent');
const {
  useLoomSignal,
  useLoomState,
  useLoomComputed,
  useLoomEffect,
  useLoomMount,
  useLoomValue,
  useLoomContext,
  useLoomRef,
} = require('../Renderer/loom/LoomHooks');

module.exports = {
  IS_SIGNAL,
  signal,
  computed,
  effect,
  batch,
  untracked,
  isSignal,
  isSignalsUsed,
  useLoomSignal,
  useLoomState,
  useLoomComputed,
  useLoomEffect,
  useLoomMount,
  useLoomValue,
  useLoomContext,
  useLoomRef,
  loomComponent,
};
