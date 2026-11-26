/**
 * W1: elides the wrapper fibers of RN's `View` and `Text`. The Metro integration routes `react/jsx-runtime`
 * here; every element goes to the real runtime, except a `View` or `Text` element whose props the component
 * would turn into native props (`loomHostViewProps` / `loomHostTextProps`, next to the components), which
 * becomes the host element directly: one fiber instead of a ForwardRef or function component plus the host
 * component. The ref goes to the host element and yields the same public instance. Active with the Loom JS
 * renderer.
 */
'use strict';

const real = require('react/jsx-runtime');
const LoomSelect = require('./LoomSelect');
const {isSignal, isSignalsUsed, notePassedTo} = require('./LoomSignals');
let Snapshot = null;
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
// Valid only with the Loom JS renderer (a host type the Fabric renderer does not know must never reach it).
// Decided once the native binding exists, then cached.
let enabled = null;
// `jsFold`: host-only subtrees become one block fiber (LoomFold.js). A launch that replayed a snapshot does not
// fold: React hydrates the replayed views one for one, and a block is not one of them. A re-render of a hydrated
// component must not change its fibers' types, so this holds for the whole process, not only the hydrating pass.
let folding = false;
// The runtime fold (LoomFold.js) analyses each host element it is given, and that costs more than the fibers it
// saves: 2x to 3x slower than plain elements in the production microbench (`yarn bench:fold`, trees profile, deep,
// row, components). Off. Folding is the compile-time block (`react-native-loom/babel`, LoomBlockRuntime.js).
const RUNTIME_FOLD = false;
function isEnabled() {
  if (enabled === null) {
    const native = global.nativeFabricUIManager;
    if (native == null) {
      return false;
    }
    enabled = LoomSelect.isEnabled();
    folding = enabled && native.loomSettings != null && native.loomSettings.jsFold === true;
  }
  return enabled;
}

/**
 * Replaces a signal child with the host element that renders it (`LoomSignalText`, LoomBind.js), so
 * a value change is one text op and never a render. Inert until an app creates its first signal.
 */
function bindChildren(children) {
  if (Array.isArray(children)) {
    let copy = null;
    for (let i = 0; i < children.length; i++) {
      if (isSignal(children[i])) {
        if (copy === null) {
          copy = children.slice();
        }
        copy[i] = real.jsx('LoomSignalText', {signal: children[i]}, undefined);
      }
    }
    return copy === null ? children : copy;
  }
  if (isSignal(children)) {
    return real.jsx('LoomSignalText', {signal: children}, undefined);
  }
  return children;
}

/** Development only: remembers which component a signal prop went to, for the render-read warning. */
function noteSignalProps(type, props) {
  for (const name in props) {
    if (isSignal(props[name])) {
      notePassedTo(props[name], type.displayName || type.name || 'Anonymous');
    }
  }
}

/** Loads the modules the elision needs; only with the Loom JS renderer, so the Fabric arm never reads them. */
function load() {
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
  Fold.init(NativeView, real);
  Snapshot = require('./LoomSnapshot');
}

function build(create, type, props, key) {
  if (isEnabled()) {
    if (View === null) {
      load();
    }
    if (isSignalsUsed() === true && props != null && props.children !== undefined) {
      const children = bindChildren(props.children);
      if (children !== props.children) {
        props = {...props, children};
      }
    }
    if (type === View) {
      let hostProps = props;
      for (const name in props) {
        if (VIEW_OWN_PROPS[name] === true) {
          // View.js rewrites these props: apply the same mapping here (null: the wrapper stays).
          hostProps = hostViewProps(props);
          if (hostProps === null) {
            return create(type, props, key);
          }
          break;
        }
      }
      return RUNTIME_FOLD && folding && !Snapshot.isReplayed() ? Fold.fold(real, NativeView, hostProps, key, create) : create(NativeView, hostProps, key);
    }
    if (type === Text) {
      const host = hostTextProps(props);
      if (host !== null) {
        // Not 'RCTText': the host config decides between RCTText and RCTVirtualText from the host context.
        return RUNTIME_FOLD && folding && !Snapshot.isReplayed() ? Fold.fold(real, 'LoomText', host, key, create) : create('LoomText', host, key);
      }
    }
  }
  if (__DEV__ && typeof type === 'function' && props != null && isSignalsUsed() === true) {
    noteSignalProps(type, props); // a View or Text took its signals above; anything reaching here reads them itself
  }
  if (RUNTIME_FOLD && folding && type === real.Fragment && create === real.jsx && props != null && Array.isArray(props.children)) {
    // `<>{items.map(...)}</>`: one dynamic child, which a block must not flatten into its shape.
    const element = create(type, props, key);
    Fold.noteDynamicList(element);
    return element;
  }
  return create(type, props, key);
}

function jsx(type, props, key) {
  return build(real.jsx, type, props, key);
}

// `jsxs` is the call Babel emits for static children: the real one skips the list-key check for them.
function jsxs(type, props, key) {
  return build(real.jsxs, type, props, key);
}

/**
 * `react/jsx-dev-runtime` (babel-preset-expo in development) routes here too: `jsxDEV` is the same call
 * with a static-children flag (React 19 ignores the source and self arguments), so wrapper elision,
 * signal children and folding behave the same in development.
 */
function jsxDEV(type, props, key, isStaticChildren) {
  return build(isStaticChildren === true ? real.jsxs : real.jsx, type, props, key);
}

/** Whether host subtrees become blocks now (the Loom JS renderer, `jsFold`, and not a launch that replayed a snapshot). */
function isFolding() {
  if (!isEnabled()) {
    return false;
  }
  if (View === null) {
    load();
  }
  return folding && !Snapshot.isReplayed();
}

module.exports = {Fragment: real.Fragment, jsx, jsxs, jsxDEV, isFolding};
