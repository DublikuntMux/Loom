---
aside: false
---

# What stays the same

Switching the JS renderer changes how React talks to native, not what your code sees. This page
explains what keeps working and why, so you know what to expect before you switch and where to
look if a library misbehaves after it.

## Your app

Components render the same way. React's features (hooks, context, Suspense, transitions,
`useDeferredValue`, Activity, portals) come from React itself, not from the renderer, so they
behave exactly as before. Styles from `StyleSheet.create` are the same objects. Loom attaches a
hidden identifier to each so native can recognize it, and nothing that lists, spreads or flattens
a style can see it.

Refs give you the same objects as before. Measuring a view, reading its layout, calling the DOM-like
methods React Native added in its new architecture, and passing a ref to `findNodeHandle` all work
as they do with ReactFabric.

Events reach the same handlers with the same event objects. Touch handling goes through the same
responder system, so `PanResponder`, `Pressable` and the touchables behave the same way, and
`onLayout` reports the same values. [JS events](/architecture/js-events) explains how the renderer
delivers them.

Errors go where they went before: React's root error options work, and by default an error shows
in LogBox with its component stack.

## Libraries

Most libraries only use React Native's public components and APIs, and they need nothing from the
renderer. Some go deeper. Reanimated, Gesture Handler, Unistyles and React DevTools read React's
internal fiber tree to find the native view behind a component. Loom's instances use the same field
names as ReactFabric's at the places those libraries read, so they find the same tag, the same
props and the same public instance.

There are two small differences for code that goes this deep. The props an instance reports are
those of the last commit, not of a render still in progress. A text node has a native handle but
not the extra wrapper object that views have, which is also true of ReactFabric.

Some libraries need a C++ shadow node rather than a handle, for example to read layout on the UI
thread. Loom's compatibility layer builds one for exactly the components that need it.
[Supported libraries](/guide/compatibility/libraries) lists what has been verified, and
[Reanimated](/guide/motion/reanimated) covers the most common case in detail.

## Fewer fibers

With this renderer, a `View` or `Text` element becomes the native element directly, instead of a
component that renders the native element. React reconciles one fiber instead of two, and React
DevTools shows the element without its wrapper:

```text
ReactFabric                    Loom JS renderer
<Card>                         <Card>
  <View>                         <RCTView>
    <RCTView>                      <LoomText>
      <Text>
        <RCTText>
```

A ref still gives you the same public instance:

```tsx
const ref = useRef<React.ComponentRef<typeof View>>(null);
// ...
<View ref={ref} />;
ref.current?.measure((x, y, width, height) => console.log(width, height));   // as before
```

A `View` with props that the wrapper translates (accessibility props written in their ARIA form,
`id`, `tabIndex`) keeps the wrapper when the translation can't be applied directly, so those props
behave exactly as before.

## Developer tools

React DevTools, the element inspector and Fast Refresh connect the same way they do with
ReactFabric. Debug builds of Loom's native code also check every commit they receive and stop with
a precise message if one is malformed; release builds skip the check.

## Next

- [Differences from Fabric](/guide/rendering/differences): the deliberate changes, all in one
  table.
- [Folding](/guide/rendering/folding): one fiber for a whole tree of views.

## Style mistakes

In development, Loom checks each view's style values and logs an error for one that native would
drop: a color it can't read, a string where a number goes, an unknown key ("did you mean
`backgroundColor`?"), a value outside an enum. The error names the component, the file and line of
its JSX, what was expected, and how to fix it. Release builds don't include the check.
