'use strict';

/**
 * Keeps Loom's folded trees working with Uniwind 1. Uniwind's `View` and `Text` are wrappers that resolve `className`
 * to a style with a hook on every render (`useStyle`: the style store, the theme and platform listener, and the
 * `UniwindContext` for a scoped theme or variables). A folded tree has no wrapper per node, so each wrapper gets
 * `loomHost` (`mapsProps`): the same resolution as a plain function of the node's props, the context read at the block,
 * and a subscription to what the style depends on, so a theme or orientation change re-resolves the node with no render.
 *
 * The store, the listener and the context are files of Uniwind, not part of its public API (adapters/js.json).
 */
const {UniwindStore} = require('uniwind/src/core/native');
const {UniwindListener} = require('uniwind/src/core/listener');
const {UniwindContext} = require('uniwind/src/core/context');
const {View} = require('uniwind/src/components/native/View');
const {Text} = require('uniwind/src/components/native/Text');

const LINE_BREAKS = ['auto', 'loose', 'normal', 'strict'];
const WORD_BREAKS = ['normal', 'auto-phrase'];

function lineBreakProps({lineBreak, wordBreak}) {
  return {
    ...(lineBreak !== undefined && LINE_BREAKS.includes(lineBreak) && {lineBreak}),
    ...(wordBreak !== undefined && WORD_BREAKS.includes(wordBreak) && {wordBreak}),
  };
}

/** Subscribes to what the resolved styles depend on; a change made since they were resolved notifies at once. */
function followStyles(results) {
  const dependencies = [];
  for (const result of results) {
    for (const dependency of result.dependencies) {
      if (!dependencies.includes(dependency)) {
        dependencies.push(dependency);
      }
    }
  }
  if (dependencies.length === 0 && !__DEV__) {
    return undefined;
  }
  const snapshot = UniwindListener.getSnapshot(dependencies);
  return notify => {
    const dispose = UniwindListener.subscribe(notify, dependencies);
    if (snapshot !== UniwindListener.getSnapshot(dependencies)) {
      Promise.resolve().then(notify);
    }
    return dispose;
  };
}

function hasClass(name) {
  return name !== undefined && name !== null && name !== '';
}

function viewHost(props, env) {
  if (!hasClass(props.className)) {
    return undefined;
  }
  const result = UniwindStore.getStyles(props.className, props, undefined, env.read(UniwindContext));
  return {props: {...props, style: [result.styles, props.style]}, subscribe: followStyles([result])};
}

function textHost(props, env) {
  if (!hasClass(props.className) && !hasClass(props.selectionColorClassName)) {
    return undefined;
  }
  const context = env.read(UniwindContext);
  // A Text with a press handler is never folded (the compiler leaves it as it is), so a folded Text is never pressed: the
  // wrapper's pressed state, and the press handlers it adds to track it, have nothing to do here.
  const state = {isPressed: false, isDisabled: Boolean(props.disabled)};
  const styled = UniwindStore.getStyles(props.className, props, state, context);
  const accent = UniwindStore.getStyles(props.selectionColorClassName, props, state, context);
  const style = styled.styles;
  const mapped = {...lineBreakProps(style), ...props, style: [style, props.style]};
  // Only the props the wrapper sets to a value: a Text prop present as undefined still counts as set for a folded Text.
  const selectionColor = props.selectionColor ?? accent.styles.accentColor;
  if (selectionColor !== undefined) {
    mapped.selectionColor = selectionColor;
  }
  const numberOfLines = style.WebkitLineClamp ?? props.numberOfLines;
  if (numberOfLines !== undefined) {
    mapped.numberOfLines = numberOfLines;
  }
  return {props: mapped, subscribe: followStyles([styled, accent])};
}

viewHost.mapsProps = true;
textHost.mapsProps = true;

// A release that changed what this imports leaves the components as they are: their trees render unfolded.
if (
  UniwindStore != null &&
  typeof UniwindStore.getStyles === 'function' &&
  UniwindListener != null &&
  typeof UniwindListener.subscribe === 'function' &&
  typeof UniwindListener.getSnapshot === 'function' &&
  UniwindContext != null &&
  View != null &&
  Text != null
) {
  View.loomHost = viewHost;
  Text.loomHost = textHost;
} else if (__DEV__) {
  console.warn('Loom: the Uniwind adapter found a different Uniwind than it was written for; its trees render unfolded.');
}
