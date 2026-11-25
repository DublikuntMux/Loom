// The `stock` build (LOOM_BENCH_STOCK=1) bundles plain React Native, which has no Loom. The few bench
// imports from `react-native/Libraries/Loom` resolve to this file there (see metro.config.js), so the
// same app source bundles for both. Nothing here runs on the timed screens: snapshots do not exist in
// stock (`isReplayed` is false, `capture` does nothing) and the signals screen is not one of them.
const noop = () => {};

const React = require('react');
const {View} = require('react-native');

module.exports = {
  // LoomShell is a plain View in stock: it has no snapshot to be a placeholder in.
  LoomShell: ({id, ready, color, ...props}) => React.createElement(View, props, ready === false ? null : props.children),
  LoomSnapshot: {isReplayed: () => false, capture: noop},
  bind: sig => sig,
  LoomDevOverlay: () => null,
  batch: fn => fn(),
  loomComponent: component => component,
  useLoomSignal: initial => ({value: initial, peek: () => initial}),
  useLoomValue: sig => sig.peek(),
  useLoomComputed: compute => ({value: compute(), peek: compute}),
};
