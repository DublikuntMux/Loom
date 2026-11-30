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

## How it finds Loom state

Loom state only ever comes from Loom: `signal`, `computed`, `createStore` and the Loom hooks. The
plugin follows it from there, across your whole app, wherever it goes:
- **Imports and exports**, including re-exports from an `index.ts`, `import * as`, default exports
  and the path aliases in your `tsconfig.json` (`@/state`).
- **Props.** `<Row item={app.todos[0]} />` means `Row`'s `item` holds store data, in whichever file
  `Row` lives, even if that file never imports Loom. Props forwarded with `{...props}` are followed too.
- **Context.** A provider given a store (`<AppContext.Provider value={app}>`) makes every
  `useContext(AppContext)` a store.
- **Hooks and helpers.** A hook that returns store data, and a helper that reads it or is given it.

<LoomDiagram name="flowindex" />

::: tip Think of a tracked parcel
Loom state is a parcel with a tracking number. The compiler doesn't guess which houses might get one.
It reads the delivery route from the depot (`signal`, `createStore`) through every hand-off (an
export, a prop, a context, a hook's return value) to the door where it is opened (a read). Only the
houses on a route get the special treatment.
:::

So a component is compiled and tracked exactly when its render reads something that really holds
Loom state. A component that reads `user.name` from an ordinary object costs nothing, wherever it is.

To see across files, Loom indexes your app when Metro starts: each source file is summarised once (what
it exports, what each component reads, what it passes to whom), and only files changed since the last
start are read again. The first start of a large app takes a few seconds; later starts are close to
free. Libraries in `node_modules` are not indexed: they get [snapshots](/guide/signals/stores#passing-store-data-to-other-components),
which are plain values.

### When it can't be sure

A component that is passed around as a value in your own code, for example listed in an object
(`const screens = {Home, Settings}`) or given to another component as a prop, has callers the plugin
can't see. If such a component reads a field of one of its props, the plugin tracks it to be safe:

```tsx
export const screens = {Home, Settings};   // Home is now a value: who renders it, with what?

function Home({route}: {route: {params: {title: string}}}) {
  const {title} = route.params;              // a prop field read in the body: tracked, just in case
  return <Text>{title}</Text>;
}
```

If `route` never holds Loom state, the tracker costs one hook and never fires. A
read the plugin can't place is never dropped silently: in development it is
[reported](#when-a-read-is-missed).

### While Metro is running

The index is built when Metro starts. If an edit makes Loom state reach a component it didn't reach
before (you start passing a store to a component in another file), that component was compiled
before the change. Metro says so in its terminal (`changed how Loom state reaches ...`); restart Metro
to compile it again. Release builds always start a fresh Metro, so they always match your code.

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

## Reads in the render make the component track them

If a component (a function whose name starts with a capital letter and that returns JSX, under any
wrapper such as `memo`, `forwardRef` or `observer`) or a hook (a function whose name starts with `use`)
still reads Loom state outside its views, the plugin adds one hook at the top and a `finally` at the
end:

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
it again. Reading counts however it's written: `.value`, a field, destructuring
(`const {name} = user`), spreading, or a loop over a list. A call counts too, when the function it
calls reads Loom state: a helper like `formatTotal(cart)` or `isOverdue()`, in the same file or
imported. A custom hook that reads Loom state tracks itself, so calling it adds nothing to the
component.

Reads in event handlers (`on...` props), effects, `useCallback`, timers and computed values don't
count: they don't run during the render. Neither do `peek()` and `subscribe()`, which read without
tracking.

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

## When a read is missed

Code the plugin doesn't compile still works as plain JavaScript: a read returns the current value, and
nothing subscribes. Development builds catch a component that reads Loom state during its render with
nothing tracking it, and show it as an error in LogBox, once per place:

```text
Loom: <PriceTag> read `cart.total` while rendering (PriceTag (src/PriceTag.tsx:12)), but nothing
tracks it, so it will not render again when the value changes. ...
```

The message says why the plugin missed it. Usually Loom state reached the component through code the
plugin doesn't follow (a library that hands your component store data it was given without a
snapshot), or Metro needs a restart after an edit. The fix is to read the value in a component that
receives it as a prop, or to hand code outside your app a `snapshot(value)`. A store passed straight
to a native view's prop is an error too, since a native view reads its props outside any render.
Production builds have none of these checks.
