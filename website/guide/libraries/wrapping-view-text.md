---
aside: false
---

# Wrapping View and Text

This page is for a JavaScript library that exports its own `View` or `Text`: a style library that turns a `className`
into a style, a theme, a design system, or a library that links each native node to a registry.

::: warning New API
`loomHost` is part of Loom's public API for libraries, which is still being settled. It may change before it is stable;
this page will say when it does.
:::

## Why your trees render unfolded

Loom's [view folding](/guide/rendering/folding) renders a whole tree of React Native's `View` and `Text` as one block:
one fiber instead of one per element. Your `View` is a component with its own render and hooks, so a tree that uses it
cannot be one block. It still renders correctly, but unfolded.

<LoomDiagram name="libfold" />

`loomHost` tells Loom what your wrapper does, so the block can do it for each node itself.

## Add `loomHost`

Put the function on the component you export. It is your wrapper's render without hooks: what it would pass to React
Native's `View`, and what it would do with the ref.

```js
export const View = props => {
  const style = useClassName(props.className); // your hook
  return <RNView {...props} style={[style, props.style]} />;
};

View.loomHost = (props, env) => {
  if (!props.className) {
    return undefined; // nothing to do: the node renders as React Native's View
  }
  const resolved = resolveClassName(props.className, env.read(ThemeContext));
  return {
    props: {...props, style: [resolved.style, props.style]},
    subscribe: notify => themeStore.subscribe(notify), // returns the unsubscribe
  };
};
View.loomHost.mapsProps = true; // it returns props
```

That is all. Loom finds the function by looking at the component a module imports as `View` or `Text`, once, the first
time a block renders: there is nothing to register and no build setting. Outside a folded block your component renders
as it always does.

## What Loom does with it

<LoomDiagram name="libhost" />

Loom calls `loomHost` for each `View` (or `Text`) node of a folded block, with the node's props as your component would
receive them, and again whenever one of those props changes. What it returns:

### `props`

Replace the node's props, as your `<RNView {...props} />` would. Set `loomHost.mapsProps = true` when the function
returns props: Loom then runs it for every node, also one whose props are all static (a static `className`).

### `ref`

A ref callback, attached to the node as your wrapper's ref would be (it may return its cleanup, as in React 19). It runs
after the commit that created the node was sent, so the native node exists, and it gets the public instance a `View`
ref gets. The function may also return the ref callback alone instead of an object.

### `subscribe(notify)`

Follow what the result depends on: a theme, the window size, a store. When you call `notify`, Loom runs `loomHost`
again and writes the node's new props, with no React render. Return the unsubscribe function.

### `undefined`

The node needs nothing: it renders as React Native's `View`, with the caller's own ref.

## What `env` gives you

### `env.ref`

The ref the caller passed to your component. Forward it from your ref callback, as your wrapper does.

### `env.read(Context)`

The value of a React context at the node, from the nearest provider above the block. Use it instead of `useContext`: a
block is not a component and has no hook order.

### `env.state` and `env.invalidate()`

An object kept for the node between runs, and a way to run `loomHost` again: what your wrapper's own state would do.

## Good to know

- A folded `Text` takes only the props a folded `Text` can map. A prop only an unfolded `Text` handles (a selection
  color, accessibility props) is left out, with a warning in development.
- An element with press or focus handlers is never folded, so a wrapper's interaction state is rarely needed.
- Check your `loomHost` with the same app twice, once with the Babel plugin's `fold: false`: the screen must look and
  measure the same. Loom's compat app does this for every UI kit (`scripts/ui-compat.sh`).

## Libraries Loom adapts today

Until a library ships `loomHost` itself, Loom ships a temporary adapter that sets it from outside: Unistyles and Uniwind
(`react-native-loom/adapters`). An adapter imports files that are not part of the library's public API, so it runs only
when the installed major version is one it was written for and every file it imports exists, and it checks what it
imports before it sets anything. A release that changes those files makes it step aside: the trees render unfolded, and
nothing breaks.

Each adapter is removed once its library ships `loomHost`. [UI kits](/guide/compatibility/libraries#ui-kits) lists what
each library needs to do.
