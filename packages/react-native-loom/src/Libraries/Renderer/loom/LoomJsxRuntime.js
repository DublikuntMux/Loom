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
let inlining = false; // `jsInline`: components that use no hooks are called by the parent's render
function isEnabled() {
  if (enabled === null) {
    const native = global.nativeFabricUIManager;
    if (native == null) {
      return false;
    }
    enabled = LoomSelect.isEnabled() && native.loomSettings != null && native.loomSettings.jsElide === true;
    folding = enabled && native.loomSettings.jsFold === true;
    inlining = folding && native.loomSettings.jsInline === true;
  }
  return enabled;
}

// Hook-free component inlining, asked for by LoomFold when a host element that folds has a component child (the
// element is consumed there, by a host parent, never by code that inspects its children). The component is
// called while its parent renders, with a dispatcher that throws on any hook; if it returns without one, its
// element replaces the component element (one fiber less, and the parent's block can fold the result). The first hook refuses the component for good, which
// costs the one discarded call. React re-renders a component whenever its parent hands it a new element, and
// the parent just made one, so no bailout is lost. Kept as components: classes, memo and forwardRef (not
// plain functions), anything that returns something other than an element or null, a keyed child under a
// key-less element, and any component that is not rendered inside a React render.
const HOOK_USED = {};
const INLINE_REFUSED = new WeakMap(); // component type -> why it is not inlined
let ReactInternals = null;
let hookDetector = null;

function inlineStat(name) {
  const counters = getStats();
  if (counters !== null) {
    counters.reasons['inline: ' + name] = (counters.reasons['inline: ' + name] || 0) + 1;
  }
}

function refuseInline(type, reason) {
  INLINE_REFUSED.set(type, reason);
  inlineStat(reason);
  return NOT_INLINED;
}

const NOT_INLINED = {};

function makeDetector(dispatcher) {
  const detector = {};
  for (const name in dispatcher) {
    detector[name] = () => {
      throw HOOK_USED;
    };
  }
  return detector;
}

function inlineComponent(type, props, key) {
  const known = INLINE_REFUSED.get(type);
  if (known !== undefined) {
    inlineStat('every use: ' + known);
    return NOT_INLINED;
  }
  if (ReactInternals === null) {
    ReactInternals = require('react').__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  }
  const dispatcher = ReactInternals.H;
  if (dispatcher === null) {
    return NOT_INLINED; // not inside a render: nothing to inline into
  }
  if (type.prototype != null && type.prototype.isReactComponent) {
    return refuseInline(type, 'class');
  }
  if (hookDetector === null) {
    hookDetector = makeDetector(dispatcher);
  }
  let out;
  ReactInternals.H = hookDetector;
  try {
    out = type(props);
  } catch (error) {
    if (error === HOOK_USED) {
      return refuseInline(type, 'hooks');
    }
    throw error;
  } finally {
    ReactInternals.H = dispatcher;
  }
  if (out == null || out === false) {
    return key == null ? null : refuseInline(type, 'keyed null');
  }
  if (typeof out !== 'object' || out.$$typeof === undefined || typeof out.then === 'function') {
    return refuseInline(type, 'not an element');
  }
  if (out.key !== null) {
    return refuseInline(type, 'keyed child');
  }
  const counters = getStats();
  if (counters !== null) {
    counters.inlined = (counters.inlined || 0) + 1;
  }
  if (key == null) {
    return out;
  }
  // The component's key moves to its output; a folded block keeps its shape in the key.
  return out.type === 'LoomBlock' ? real.jsx('LoomBlock', out.props, key + '#' + out.props.node.id) : real.jsx(out.type, out.props, key);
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
      Fold.init(NativeView, getStats(), real, inlining ? inlineComponent : null, NOT_INLINED);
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
