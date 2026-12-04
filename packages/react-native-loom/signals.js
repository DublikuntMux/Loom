/**
 * `react-native-loom/signals`: the signal core alone (`signal`, `computed`, `effect`, `batch`, `untracked`), with no
 * React. It is the same graph the renderer and `react-native-loom` use.
 */
'use strict';

const core = require('./runtime/signals');

module.exports = {
  signal: core.signal,
  computed: core.computed,
  effect: core.effect,
  batch: core.batch,
  untracked: core.untracked,
  isSignal: core.isSignal,
};
