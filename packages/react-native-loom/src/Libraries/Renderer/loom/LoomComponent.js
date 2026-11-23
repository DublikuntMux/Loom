/**
 * `loomComponent`: a component whose body runs once. Its props arrive as signals, so an update is a
 * signal write and reaches the host through the bindings, never a render.
 *
 *   const Row = loomComponent(function Row(props$) {
 *     const [open, setOpen] = useLoomState(false); // one per instance, created on the first render
 *     return (
 *       <View style={{opacity: props$.opacity}}>
 *         <Text>{props$.title}</Text>
 *       </View>
 *     );
 *   });
 *
 * Hooks inside `fn` must be Loom hooks (`useLoomState`, `useLoomEffect`, `useLoomValue`, …): they
 * belong to the inner component, which renders exactly once, so a React state hook would never
 * update.
 *
 * `Inner` is memoized on purpose: `fn`'s hooks are registered on its fiber, and a second render of
 * that fiber must not skip them (React rejects a shorter hook list). With stable `fn` and `props$`
 * props, memo bails out before the body runs, so the cached element (and the whole subtree) stays
 * exactly as first rendered.
 */
'use strict';

const React = require('react');
const {batch, signal} = require('./LoomSignals');

const {memo, useMemo, useRef} = React;

const Inner = memo(function LoomComponentInner({fn, props$}) {
  // The element is created once: the same identity on every render, so React does not descend.
  return useMemo(() => fn(props$), []);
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
    });
    return React.createElement(Inner, {fn, props$});
  }
  Wrapper.displayName = fn.displayName || fn.name || 'LoomComponent';
  return memo(Wrapper);
}

module.exports = {loomComponent};
