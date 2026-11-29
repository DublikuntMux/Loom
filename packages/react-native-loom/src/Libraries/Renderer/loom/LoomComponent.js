/**
 * `loomComponent`: a component whose body runs once. Its props arrive as signals, so an update is a
 * signal write and reaches the host through the bindings, never a render.
 *
 *   const Row = loomComponent(function Row(props$) {
 *     const open = useLoomSignal(false); // one per instance, created on the first render
 *     return (
 *       <View style={{opacity: props$.opacity.value}}>
 *         <Text>{props$.title.value}</Text>
 *       </View>
 *     );
 *   });
 *
 * `fn` runs in `Inner`, a memoized component with stable props (`fn`, `props$`). When the wrapper
 * re-renders, `Inner` bails out before its body, so `fn` does not run again and React does not
 * descend into the cached subtree: an update is a signal write and nothing more. `Inner` renders
 * again only for its own reasons (a signal its body reads (the compiler tracks it), or a changed context),
 * and then `fn` simply runs again with all its hooks, as any component body does.
 */
'use strict';

const React = require('react');
const {batch, signal} = require('./LoomSignals');

// Development only (LoomDevtools.js); production bundles drop the require.
const Devtools = __DEV__ ? require('./LoomDevtools') : null;

const {memo, useEffect, useRef} = React;

const Inner = memo(function LoomComponentInner({fn, props$}) {
  if (__DEV__) {
    // `Inner` bails out on a parent render, so a body that runs after its mount was re-rendered by one of its own
    // hooks (React state, a changed context, a tracked signal read): worth knowing, since the body is meant to run once.
    const mounted = useRef(false); // eslint-disable-line react-hooks/rules-of-hooks
    useEffect(() => { // eslint-disable-line react-hooks/rules-of-hooks
      mounted.current = true;
    }, []);
    if (mounted.current) {
      Devtools.loomComponentRerun(fn.displayName || fn.name || 'LoomComponent');
    }
  }
  return fn(props$);
});

/** One signal per prop key, created on the first render the key is seen. */
function createPropSignals(props) {
  const signals = Object.create(null);
  for (const key in props) {
    signals[key] = signal(props[key]);
  }
  return signals;
}

function loomComponent(fn) {
  function Wrapper(props) {
    const ref = useRef(null);
    if (ref.current === null) {
      ref.current = createPropSignals(props);
    }
    const props$ = ref.current;
    // A later render only writes values: one notification per batch, no render below.
    batch(() => {
      for (const key in props) {
        const existing = props$[key];
        if (existing === undefined) {
          props$[key] = signal(props[key]);
        } else {
          existing.value = props[key];
        }
      }
      for (const key in props$) {
        if (!(key in props)) {
          props$[key].value = undefined; // the prop was dropped
        }
      }
    });
    return React.createElement(Inner, {fn, props$});
  }
  Wrapper.displayName = fn.displayName || fn.name || 'LoomComponent';
  return memo(Wrapper);
}

module.exports = {loomComponent};
