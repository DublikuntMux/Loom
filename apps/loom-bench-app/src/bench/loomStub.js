// The `stock` build (LOOM_BENCH_STOCK=1) bundles plain React Native, which has no Loom. The few bench
// imports from `react-native/Libraries/Loom` resolve to this file there (see metro.config.js), so the
// same app source bundles for both. Nothing here runs on the timed screens: snapshots do not exist in
// stock (`isReplayed` is false, `capture` does nothing) and the signals screen is not one of them.
const noop = () => {};

module.exports = {
  LoomSnapshot: {isReplayed: () => false, capture: noop},
  loomComponent: component => component,
  useLoomState: initial => [initial, noop],
  useLoomValue: value => value,
  useLoomComputed: compute => ({value: compute()}),
};
