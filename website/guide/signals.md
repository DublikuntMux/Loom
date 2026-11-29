---
aside: false
---

# Signals

A signal is a value you can read and write that React does not track. Hand one to a `View` or
`Text` as a prop, a style value or a child, and Loom updates that one native view when the value
changes. The component does not render, React does not diff, and nothing above the view is touched.

```tsx
"use loom";
import {Pressable, Text, View} from 'react-native';
import {useState} from 'react';

function Counter() {
  const [count, setCount] = useState(0);
  return (
    <View>
      <Text>{count}</Text>
      <Pressable onPress={() => setCount(c => c + 1)}><Text>+1</Text></Pressable>
    </View>
  );
}
```

With the Babel plugin ([below](#the-babel-plugin)), the file above never re-renders `Counter`:
`useState` becomes `useLoomState`, and `{count}` becomes a text binding. Without the plugin you
write the same thing with `useLoomState` directly.

Signals need the Loom JS renderer (`jsRenderer: 'loom'`, see [Setup](#setup)). On any other
renderer the API is not wired to the host and a signal handed to a view is just an object.

<LoomDiagram name="signalvsstate" />

## Setup

| Step | What |
|---|---|
| Renderer | The Loom JS renderer on: the `jsRenderer` startup setting (`loom` or `fabric`). In the Expo config plugin it is the `jsRenderer` option, default `fabric`. |
| Import | `import {...} from 'react-native/Libraries/Loom'` |
| Babel plugin | Optional: `react-native-loom/babel-plugin-loom-signals`, per file with `"use loom"` |

Read the active value at runtime with `Loom.jsRenderer` (`import {Loom} from 'react-native-loom'`); the other switches are on [Configuration](/reference/configuration).

## The API

All of it is exported from `react-native/Libraries/Loom`.

### Signal core

| Export | What it does |
|---|---|
| `signal(initial, options?)` | A writable source: `.value` (tracked read, and write), `.peek()` (untracked read), `.subscribe(fn)` (returns an unsubscribe; `fn` is not called for the current value). `options.native` is [below](#native-signals) |
| `computed(fn)` | Read-only, lazy and cached; tracks the signals `fn` reads |
| `effect(fn)` | Runs `fn` now and again when a signal it read changes; `fn` may return a cleanup. Returns `dispose()` |
| `batch(fn)` | Writes inside `fn` notify once, at the outermost exit |
| `untracked(fn)` | Runs `fn` without recording what it reads |
| `isSignal(x)` | True for a signal, a computed value or a read-only view |
| `isSignalsUsed()` | True once any signal exists in this app |

An equal write (`Object.is`) does nothing: no version change, no effect. A signal converts to its
current value in a template string or `+` (`valueOf`, `toString`), without tracking. An effect
that writes its own source throws `Loom signals: effect loop` after 100 passes instead of freezing.
If one effect throws, the other effects of that pass still run and the first error is rethrown.

### Hooks

| Hook | What it does |
|---|---|
| `useLoomState(initial, options?)` | `[sig, set]`. `sig` is read-only, `set(value or updater)` writes it. Created once, kept for the component's life. It never re-renders the component |
| `useLoomComputed(fn)` | A `computed` created once; `fn` always sees the latest closure |
| `useLoomEffect(fn)` | An effect with no dependency array: runs after commit, re-runs when a signal it read changes, cleans up on unmount, survives StrictMode's second mount |
| `useLoomMount(fn)` | `useEffect(fn, [])` |
| `useLoomValue(sig)` | Subscribes this component: it re-renders when `sig` changes, and the hook returns the value |

`useLoomState` is not `useState`. A change to its signal never schedules a React render. The only
way a signal re-renders a component is `useLoomValue(sig)`. In development, assigning to the `.value`
of the read-only signal throws `Loom: write through the setter returned by useLoomState`.

### `loomComponent`

A component whose body runs once. Its props arrive as signals, one per prop key:

```tsx
import {loomComponent, useLoomState} from 'react-native/Libraries/Loom';

const Row = loomComponent(function Row(props$) {
  const [open, setOpen] = useLoomState(false);
  return (
    <View style={{opacity: props$.opacity}}>
      <Text>{props$.title}</Text>
    </View>
  );
});
```

When the parent re-renders, the wrapper writes the new prop values into the signals in one batch.
The body does not run again and React does not descend into the returned subtree. The body runs
again only for its own reasons: a `useLoomValue` inside it, or a context change. Use Loom hooks
inside; a React `useState` there would never re-render the row. A prop that disappears becomes
`undefined`; a key first seen on a later render gets its signal then.

## What you can bind

| Where the signal is | Updates |
|---|---|
| A top-level prop of a host view or text: `<View opacity={sig}>` | That prop |
| A value of a flat `style` object, such as `opacity: sig` inside `style` | That style key |
| A value inside an object layer of a style array: `style={[styles.a, {opacity: sig}]}` | That style key |
| A child: `<Text>{sig}</Text>` | The text, as one text operation |

A computed value binds exactly like a signal. A signal that holds another signal is unwrapped to
its plain value before native sees it.

Bindings are resolved when the host view is created, from the props the host receives. So:

- A signal in a prop of your own component is just an object to that component. Read it there
  (`sig.value` in a `useLoomComputed`, or `useLoomValue(sig)`), or pass it on to a `View` or `Text`.
- Nested values are not bound: `transform: [{scale: sig}]` receives the signal object. Compute the
  array in a `useLoomComputed` and bind that, or use [Reanimated](/guide/reanimated).
- A signal child becomes a small text view of its own. It sits inside the parent like any child, and
  inherits the surrounding text style.

### Native signals

`useLoomState(1, {native: true})` (or `signal(1, {native: true})`) moves the update out of the JS
commit path. The value is sent to Loom's native signal table, which applies it to every bound view.
It applies only to these keys and values:

| Condition | Value |
|---|---|
| Key | `opacity` or `backgroundColor` |
| Value | a number; a color may be a color string, converted the way a style color is |

Any other binding of a native signal (another key, a value native cannot take) quietly falls back
to the ordinary JS binding. Many bindings of one native signal cost one native call per tick.

## The Babel plugin

`react-native-loom/babel-plugin-loom-signals` is optional. It rewrites React state into Loom state
in files that opt in.

```js
// babel.config.js
module.exports = {
  presets: ['module:@react-native/babel-preset'],
  plugins: [require.resolve('react-native-loom/babel-plugin-loom-signals')],
};
```

A file is transformed only when it starts with the `"use loom"` directive. There are no options.

For each `const [x, setX] = useState(init)` in such a file, it changes `useState` to `useLoomState`,
adds the import, and then points every read of `x` at the cheapest correct form:

| Where `x` is read | Becomes | Effect |
|---|---|---|
| `View`/`Text` child, prop, or flat style value | `x` | A binding: no render |
| Inside a nested function (handler, effect callback) | `x.peek()` | No tracking |
| Elsewhere in the component body (a condition, arithmetic, a prop of another component), a template string, a hook dependency array | `x$`, from one hoisted `const x$ = useLoomValue(x)` | The component re-renders when `x` changes, because it needs the value |
| `x.value`, `x.peek()`, `x.subscribe`, `useLoomValue(x)` | unchanged | Already explicit |

Bindable means `View` or `Text` imported from `react-native`. A value given to a `TextInput`, to a
`Text` from another package, or to your own component is a body read (`x$`), because those would
receive a signal object where they expect a value. A `renderItem` or `.map` callback keeps its
`View`/`Text` positions as bindings.

The plugin keeps `useState` for a variable it cannot classify with certainty: an assignment
(`x = ...`), `x++`, a JSX spread, a computed key, or a setter that is passed around instead of only
called. It never emits a guess.

The bench app's counter shows the three forms in one component (`apps/loom-bench-app/src/screens/signals.tsx`):

```tsx
"use loom";
function CounterCard() {
  const [count, setCount] = useState(0);
  const doubled = useLoomComputed(() => count.value * 2);
  return (
    <View>
      <Text>{count}</Text>            {/* binding */}
      <Text>{doubled}</Text>          {/* binding */}
      <Pressable onPress={() => setCount(v => v + 1)} />
      <View>{count > 3 ? <Text>big</Text> : null}</View>   {/* render read: count$ */}
    </View>
  );
}
```

`count > 3` is the only render read, so the plugin hoists `useLoomValue(count)` for it and the
component re-renders only when the condition could change. Remove that line and `CounterCard`
renders once, however often you tap.

## With the rest of Loom

**React.** Signals and React state coexist. A parent that re-renders does not touch a bound child
beyond React's own diff, and a bound key is never written by React's update again: the host keeps
the resolved value of every bound path, so React's diff and the binding do not fight. Rendering a
signal's value with `useLoomValue` is ordinary React.

**Reanimated.** The two are independent. Reanimated drives animated styles from shared values on the
UI runtime; signals are written from JS and bound to host props. Use Reanimated for continuous
animation and gestures. Use signals for state that should update a few views without a render.
Native signals and Reanimated's animation backend both skip layout for a paint-only prop, through
separate routes in the renderer.

**Snapshots.** A first-screen snapshot fingerprints a view's props. A signal prop is
counted as its current value, so a bound view produces the same record as the same view with a plain
prop. Capture does not subscribe.

## Limits and gotchas

- `useLoomState` never re-renders. If a component needs the value in its render, it needs
  `useLoomValue` (the plugin adds it for you).
- Only host `View` and `Text` props are bound. Components that read their own props, and libraries,
  see a signal object.
- Style keys under `transform`, `shadowOffset` and other nested values are not bound.
- Native signals cover `opacity` and `backgroundColor`. Layout props (`width`, `margin`) and text go
  through the JS binding, which sends a normal update and a commit.
- A bound text child is a separate text view. `<Text>Total: {sig}</Text>` works, but a derived string is
  often better as `useLoomComputed(() => 'Total: ' + total.value)` bound as one child.
- An effect that writes its own source throws after 100 passes.

## Checking that it works

There is no dedicated debug flag. Verify the behavior directly:

1. Count renders: keep a `useRef` counter in the component and show it. Display-only state stays at 1.
2. The bench app's Signals screen (`apps/loom-bench-app/src/screens/signals.tsx`) shows `renders`, `parent renders`
   and `row body runs` beside the bound values.
3. Confirm `Loom.jsRenderer` is `'loom'`. On any other renderer nothing is bound.
4. `isSignalsUsed()` is true once the first signal is created; before that the renderer's signal code is inert.

The renderer and plugin tests live in `packages/react-native-loom`; see [Signals architecture](/architecture/signals).

## Not yet

Native sources (scroll offset, gesture, keyboard as signals), native computed expressions, layout
keys applied natively, and a store for objects and lists are designed but not built. Only what is
on this page exists.

## Related

- [The JS renderer](/guide/js-renderer)
- [Snapshots](/guide/snapshots)
