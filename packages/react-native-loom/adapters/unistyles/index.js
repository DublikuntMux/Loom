'use strict';

/**
 * Keeps Loom's folded trees working with Unistyles 3. Unistyles' Babel plugin points `View` and `Text` at wrappers that,
 * for a style with a `unistyles_` key, link the host node to its native registry through a ref and unlink it on unmount.
 * A folded tree has no wrapper per node, so each wrapper gets `loomHost`: the same link, run by the block for the nodes
 * of that type (react-native-loom/adapters/README, `loomHost`).
 *
 * The registry and the helpers are files of Unistyles, not part of its public API: Loom's Metro resolver lets this
 * file import them (integration/metro.js) and `adapters/js.json` lists the Unistyles versions this was written for.
 */
const registry = require('react-native-unistyles/src/specs');
const {hasUnistyles} = require('react-native-unistyles/src/core/hasUnistyles');
const {ScopedThemeContext} = require('react-native-unistyles/src/components/ScopedThemeContext');
const {View} = require('react-native-unistyles/src/components/native/View');
const {Text} = require('react-native-unistyles/src/components/native/Text');
const {UnistylesShadowRegistry} = registry;

/** The ref callback Unistyles' wrapper would pass to the host, or undefined for a style with no unistyle. */
function loomHost(props, env) {
  const style = props.style;
  if (!hasUnistyles(style)) {
    return undefined;
  }
  const scope = ScopedThemeContext == null ? null : env.read(ScopedThemeContext);
  const forwarded = env.ref;
  return instance => {
    let cleanup;
    if (typeof forwarded === 'function') {
      cleanup = forwarded(instance);
    } else if (forwarded != null) {
      forwarded.current = instance;
    }
    UnistylesShadowRegistry.add(instance, style, scope);
    return () => {
      try {
        if (typeof cleanup === 'function') {
          cleanup();
        } else if (typeof forwarded === 'function') {
          forwarded(null);
        } else if (forwarded != null) {
          forwarded.current = null;
        }
      } finally {
        UnistylesShadowRegistry.remove(instance);
      }
    };
  };
}

// A release that changed what this imports leaves the components as they are: their trees render unfolded.
if (
  typeof hasUnistyles === 'function' &&
  UnistylesShadowRegistry != null &&
  typeof UnistylesShadowRegistry.add === 'function' &&
  typeof UnistylesShadowRegistry.remove === 'function' &&
  View != null &&
  Text != null
) {
  View.loomHost = loomHost;
  Text.loomHost = loomHost;
} else if (__DEV__) {
  console.warn('Loom: the Unistyles adapter found a different Unistyles than it was written for; its trees render unfolded.');
}
