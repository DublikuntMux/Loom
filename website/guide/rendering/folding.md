---
aside: false
---

# Folding

Folding compiles each tree of `View` and `Text` elements in your components into one block, so React
reconciles one fiber for the tree instead of one per element. Read this page to turn it on and to
see which trees fold.

## Turn it on

Folding needs two things.

1. The Babel plugin, in `babel.config.js`:

   ```js
   module.exports = {
     presets: ['module:@react-native/babel-preset'],
     plugins: ['react-native-loom/babel'],
   };
   ```

   The plugin has the features `reactive`, `listBind`, `fold`, `signals` and `paint`, all on by default
   ([The compiler](/guide/state/compiler)).

2. The `jsFold` startup setting, with the Loom JS renderer. In the Expo plugin it is `jsFold`, on by
   default; elsewhere it is `jsFold` in the manifest (`loom.jsFold`) or the `Loom` dictionary of
   `Info.plist`, or `debug.loom.js_fold` / `-LoomJsFold` while debugging. See
   [Configuration](/reference/configuration#jsfold).

Under any other renderer, or with `jsFold` off, the compiled code builds the same elements your JSX
would have, so the same bundle runs everywhere.

## What it does to your code

```tsx
// What you write
export function Card({title, count, footer}) {
  return (
    <View style={{padding: 12}}>
      <Text style={{fontWeight: 'bold'}}>{title}</Text>
      <Text>{count} items</Text>
      {footer}
    </View>
  );
}
```

```js
// What the plugin emits (production build, trimmed)
const _loomD1 = _loom.define([          // module scope: the tree's shape and static props, built once
  'RCTView', {style: {padding: 12}}, [
    ['RCTText', {style: {fontWeight: 'bold'}}, [_loom.x(0)]],   // slot 0: title
    ['RCTText', {}, [_loom.x(1), ' items']],                    // slot 1: count
    _loom.h(0),                                                 // hole 0: footer
  ]]);

export function Card({title, count, footer}) {
  return _loom.block(_loomD1, undefined, [title, count], [footer]);
}
```

React now reconciles one fiber for the three views instead of three. When `count` changes, the
block writes that one text and nothing else. `footer` is whatever the parent passed, so it stays a
normal React child.

## What folds

A tree is JSX rooted at a host element (`View` or `Text` imported from `react-native`, or a native
component the plugin can see), whose children are more `View`, `Text` and native components. A tree
with at least two such nodes becomes one block. Static props are baked into the block, and dynamic
values become slots, updated directly.

Other children stay as they were: a component with children, a fragment or any expression becomes a
hole in the block, rendered by React as before. Components inside the tree stay ordinary fibers.

A tree stays unfolded when the plugin can't decide it. For example:

```tsx
<View {...rest}><Text>a</Text></View>     // spread props: unfolded
<View>hello<Text>a</Text></View>          // a string child of a View: unfolded
```

The full list:

- a spread prop;
- props that `View` rewrites itself (`aria-*`, `id`, `tabIndex`, `accessibilityState` and similar);
- props `Text` handles itself (accessibility, press handlers, selection);
- a string child of a `View`;
- a `key` below the root;
- a file whose `View` and `Text` the Unistyles Babel plugin replaces, when the Unistyles version has no Loom adapter (every file under its `root`, a file that imports `react-native-unistyles`, and the paths and imports it is given): it carries no block descriptors;
- a file whose elements another library creates, through a JSX import source other than React's (NativeWind 4, Emotion) or a JSX pragma;
- a tree whose `View` or `Text` is another module's component, unless that component has a `loomHost` (Unistyles and Uniwind through Loom's adapters, see [Supporting Loom](/guide/libraries/wrapping-view-text)): it renders unfolded with that component.

In development each unfolded tree is reported with the reason and its file and line.

Folding applies whether a component uses React state or Loom state.
