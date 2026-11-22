/**
 * W1: elides RN's `View` wrapper fiber. The Metro integration routes `react/jsx-runtime` here; every
 * element goes to the real runtime, except a `View` element whose props `View.js` would hand on
 * unchanged, which becomes the host element directly (one fiber instead of a ForwardRef plus the host
 * component). The ref goes to the host element and yields the same public instance. Active only while
 * `global.__loomW1` is true; the profiling build counts what was elided and what was kept, by reason.
 */
'use strict';

const real = require('react/jsx-runtime');

// The props `View.js` rewrites (its VIEW_OWN_PROPS): a View with any of them keeps its wrapper.
const VIEW_OWN_PROPS = {
  'accessibilityState': true,
  'accessibilityValue': true,
  'aria-busy': true,
  'aria-checked': true,
  'aria-disabled': true,
  'aria-expanded': true,
  'aria-hidden': true,
  'aria-label': true,
  'aria-labelledby': true,
  'aria-live': true,
  'aria-modal': true,
  'aria-selected': true,
  'aria-valuemax': true,
  'aria-valuemin': true,
  'aria-valuenow': true,
  'aria-valuetext': true,
  'id': true,
  'tabIndex': true,
};

let View = null;
let NativeView = null;
const stats = global.__LOOM_PROFILE === true ? {view: 0, elided: 0, ownProps: 0} : null;
if (stats !== null) {
  global.__loomW1Stats = stats;
}

function jsx(type, props, key) {
  if (global.__loomW1 === true) {
    if (View === null) {
      View = require('../../Components/View/View').default;
      NativeView = require('../../Components/View/ViewNativeComponent').default;
    }
    if (type === View) {
      if (stats !== null) {
        stats.view++;
      }
      for (const name in props) {
        if (VIEW_OWN_PROPS[name] === true) {
          if (stats !== null) {
            stats.ownProps++;
          }
          return real.jsx(type, props, key);
        }
      }
      if (stats !== null) {
        stats.elided++;
      }
      return real.jsx(NativeView, props, key);
    }
  }
  return real.jsx(type, props, key);
}

module.exports = {Fragment: real.Fragment, jsx, jsxs: jsx};
