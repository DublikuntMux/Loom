---
aside: false
---

# The compiler

Loom state needs no hooks to read values because the Babel plugin `react-native-loom/babel` rewrites
the reads for you. This page shows how to set it up, exactly what it rewrites, and what it leaves
alone. Read it to understand what your code turns into, or when a read doesn't behave as you
expected.

## Setting it up

Add the plugin to `babel.config.js`:

```js
module.exports = {
  presets: ['module:@react-native/babel-preset'],
  plugins: ['react-native-loom/babel'],
};
```

With Expo, add it the same way, after `babel-preset-expo`. The plugin has a few features, all on by
default. The
one described here is `reactive`. Turning it off with `['react-native-loom/babel', {reactive: false}]`
leaves reads as you wrote them, which then never update a view or a component.

## Which files it compiles

It compiles a file only if the file uses Loom state:
- the file imports `react-native-loom` (a type-only import counts, so a component that types a prop
  as `Signal<number>` is compiled), or
- it imports a signal or a store from one of your own modules (for example
  `import {app} from './store'`, where `store.ts` makes `app` with `createStore`).

Every other file, including React Native's own code and libraries that don't use Loom, is left
exactly as it was and costs nothing.

## Reads in a View or Text become bindings

On a `View` or `Text` from React Native, and on `LoomShell`, the plugin rewrites each prop, style
value and text child that reads Loom state:

::: v-pre
| You write | It becomes |
|---|---|
| `<Text>{count.value}</Text>` | `<Text>{count}</Text>`: the signal itself, bound |
| `<View style={{opacity: fade.value}} />` | the same, for a style value |
| `<Text>{count.value * 2} items</Text>` | the expression as a computed value the text follows |
| `<Text>{app.user.name}</Text>` | the store field as a computed value |
:::

A computed value made this way is evaluated once on the spot. If it read no Loom state (a `.value`
property of an ordinary object, for example), the plain result is used instead, so the rewrite never
changes what a non-reactive expression does.

Some reads are left for the component's render instead, each for a reason:
- **It builds elements**, like `{todos.value.map(t => <Row ... />)}`: elements can't be bound.
- **It picks a whole style object**, like `style={active.value ? s.on : s.off}`. Only the values
  inside a literal style object or array are bound.
- **It's a prop of another component**: that component receives the value (or, for store data and a
  library component, a [snapshot](/guide/signals/stores#passing-store-data-to-other-components)).

## Reads in the body make the component track them

If a component (a function whose name starts with a capital letter and that returns JSX) or a hook (a
function whose name starts with `use`) still reads Loom state outside its views, the plugin adds one
hook at the top and a `finally` at the end. It does the same when the component reads a field of one
of its props or of a context value, because that may be a store passed in:

```tsx
function Inbox() {
  const tracker = __loom.track();   // added
  try {
    if (session.value == null) return <SignIn />;
    return <MessageList messages={inbox.messages} />;
  } finally {
    tracker.end();                  // added
  }
}
```

While the body runs, every value it reads subscribes the component. A change to any of them renders
it again. A component whose props turn out to be plain values pays only for the hook: nothing
subscribes. A custom hook that reads Loom state gets the same treatment, so a component calling it
renders when the hook's values change.

Reads in event handlers (`on...` props), effects, `useCallback`, timers and computed values don't
count: they don't run during the render.

## Reanimated

Reanimated's shared values also use `.value`, and the plugin leaves them alone. A `.value` read on
something made by `useSharedValue`, `useDerivedValue` or `makeMutable` is not rewritten. Callbacks that
run on the UI thread or when a shared value changes (`useAnimatedStyle`, `useAnimatedProps`,
`useDerivedValue`, `useAnimatedReaction`, the `with...` animation callbacks, `runOnUI`, and any function
marked `'worklet'`) don't count as render reads.

A shared value that reaches a component through a prop can't be recognized. Its `.value` in a view
goes through the plugin's check and comes out as the plain value, exactly as written.

## Inside a LoomList row

A row of a [LoomList](/guide/loomlist/) goes through a second compiler step that turns how the item
reaches the row's views into programs native can evaluate. A read the plugin rewrote into a computed
value is understood by that step too, so a row with `{liked.value ? '♥' : '♡'}` still scrolls with no
JavaScript ([Rows and state](/guide/loomlist/rows)).

## Seeing what it did

In development builds, every rewrite is reported to DevTools with its file and line, the code, and
what it became, including the reads left to a render and why. Open the **Compiler** tab
([Debugging](/guide/signals/debugging)). Production builds drop the report and the names.

## Without the compiler

Code the plugin doesn't compile still works as plain JavaScript. A read returns the current value, and
nothing subscribes. A development build warns when a component reads Loom state during its render
without the plugin, naming the component and the place.
