/**
 * W1: elides the wrapper fibers of RN's `View` and `Text`. The Metro integration routes `react/jsx-runtime`
 * here; every element goes to the real runtime, except a `View` or `Text` element whose props the component
 * would turn into native props (`loomHostViewProps` / `loomHostTextProps`, next to the components), which
 * becomes the host element directly: one fiber instead of a ForwardRef or function component plus the host
 * component. The ref goes to the host element and yields the same public instance. Active only with the
 * `jsElide` startup setting on the Loom JS renderer; the profiling build counts what was elided and what was
 * kept, by reason.
 */
'use strict';

const real = require('react/jsx-runtime');
const LoomSelect = require('./LoomSelect');
let Fold = null; // loaded when the elision is on: the renderer's modules stay out of the Fabric arm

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
let Text = null;
let hostTextProps = null;
let hostViewProps = null;
let stats; // undefined until the first elision check; null when not profiling
function getStats() {
  if (stats === undefined) {
    stats = global.__LOOM_PROFILE === true ? {view: 0, viewElided: 0, viewOwnProps: 0, text: 0, textElided: 0, textRefused: 0, folded: 0, blocks: 0, blockNodes: 0, unfolded: {}, reasons: {}} : null;
    if (stats !== null) {
      global.__loomW1Stats = stats;
    }
  }
  return stats;
}

// The `jsElide` startup setting, valid only with the Loom JS renderer (a host type the Fabric renderer does
// not know must never reach it). Decided once the native binding exists, then cached.
let enabled = null;
let folding = false; // `jsFold`: host-only subtrees become one block fiber (LoomFold.js)
function isEnabled() {
  if (enabled === null) {
    const native = global.nativeFabricUIManager;
    if (native == null) {
      return false;
    }
    enabled = LoomSelect.isEnabled() && native.loomSettings != null && native.loomSettings.jsElide === true;
    folding = enabled && native.loomSettings.jsFold === true;
  }
  return enabled;
}

function jsx(type, props, key) {
  if (isEnabled()) {
    if (View === null) {
      View = require('../../Components/View/View').default;
      const ViewModule = require('../../Components/View/View');
      hostViewProps = ViewModule.loomHostViewProps;
      NativeView = require('../../Components/View/ViewNativeComponent').default;
      // Evaluating these registers the host components' view configs, which the elided paths no longer touch.
      const TextNative = require('../../Text/TextNativeComponent');
      TextNative.NativeText; // eslint-disable-line no-unused-expressions
      TextNative.NativeVirtualText; // eslint-disable-line no-unused-expressions
      const TextModule = require('../../Text/Text');
      Text = TextModule.default;
      hostTextProps = TextModule.loomHostTextProps;
      Fold = require('./LoomFold');
      Fold.init(NativeView, getStats(), real.jsx === undefined ? real : real);
    }
    if (type === View) {
      const counters = getStats();
      if (counters !== null) {
        counters.view++;
      }
      let hostProps = props;
      for (const name in props) {
        if (VIEW_OWN_PROPS[name] === true) {
          // View.js rewrites these props: apply the same mapping here (null: the wrapper stays).
          hostProps = hostViewProps(props);
          if (hostProps === null) {
            if (counters !== null) {
              counters.viewOwnProps++;
              counters.reasons['view prop ' + name] = (counters.reasons['view prop ' + name] || 0) + 1;
            }
            return real.jsx(type, props, key);
          }
          break;
        }
      }
      if (counters !== null) {
        counters.viewElided++;
      }
      return folding ? Fold.fold(real, NativeView, hostProps, key) : real.jsx(NativeView, hostProps, key);
    }
    if (type === Text) {
      const counters = getStats();
      if (counters !== null) {
        counters.text++;
      }
      const host = hostTextProps(props, counters !== null ? counters.reasons : null);
      if (host !== null) {
        if (counters !== null) {
          counters.textElided++;
        }
        // Not 'RCTText': the host config decides between RCTText and RCTVirtualText from the host context.
        return folding ? Fold.fold(real, 'LoomText', host, key) : real.jsx('LoomText', host, key);
      }
      if (counters !== null) {
        counters.textRefused++;
      }
    }
  }
  return real.jsx(type, props, key);
}

module.exports = {Fragment: real.Fragment, jsx, jsxs: jsx};
