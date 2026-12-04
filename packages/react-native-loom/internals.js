/**
 * `react-native-loom/internals`: the renderer's own modules, for tooling and benchmarks that measure or instrument
 * them. Not an API for apps: these change with the renderer, without notice. `LoomBuffer` is null on stock React Native.
 *
 * - `LoomSignals`: the signal core (`signal`, `computed`, the render tracker); the package's own copy on stock.
 * - `LoomBuffer`: the commit buffer writer; a tool may wrap its exports before the renderer's modules load.
 */
'use strict';

module.exports = {
  get LoomSignals() {
    return require('./runtime/signals');
  },
  get LoomBuffer() {
    return require('./runtime/buffer');
  },
};
