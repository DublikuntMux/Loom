---
aside: false
---

# Animated

On Loom, every `Animated` animation runs natively, with no JavaScript per frame. `useNativeDriver`
no longer decides: an animation written with `useNativeDriver: false` runs the same way as one
written with `true`. Nothing in the app changes.

```tsx
// Runs natively on Loom, frame by frame, without JavaScript.
Animated.timing(width, {toValue: 240, duration: 300, useNativeDriver: false}).start();
```

::: tip Think of a player piano
With the JS driver, someone sits at the piano and presses every key, every frame. With the native
driver, the music is punched onto a roll once and the piano plays it alone. On Loom every
`Animated` animation gets a roll, whatever the app asked for. Your JavaScript is free while it
plays.
:::

## How it works

`Animated` builds its graph of values, interpolations and animations in React Native's C++ Native
Animated. Each frame, Loom steps that graph and writes the results through the same animation lane
Reanimated uses ([Reanimated](/guide/motion/reanimated)):

- paint props (`opacity`, `transform`, colors) go straight to the view;
- layout props (`width`, `height`, `top`, margins, ...) are laid out by Loom and mounted in the
  same frame.

Layout props can animate natively on Loom. React Native's native driver refuses them.

### What a frame costs

Each view's props are written as typed values, not converted through `folly::dynamic`. The graph's
update order is worked out once and reused until the graph changes. Each frame's values are
written in place into the props from the frame before, so a running animation allocates nothing.
All of a frame's paint-only writes reach the views in one call to the platform.

60 views animating `opacity` and `translateX` with the native driver, on a low-end Android phone
(Infinix X6516), main-thread time spent on animation per frame:

|                         | Stock   | Loom        |
| ----------------------- | ------- | ----------- |
| `Animated`, per frame   | 7.98 ms | **2.67 ms** |

See [Benchmarks](/benchmarks#animation-frame-cost) for the other animation drivers.

It works the same on iOS and Android, with JavaScript on the main thread or on its own thread. With
JavaScript on its own thread, animations keep running while JavaScript is busy. With JavaScript on
the main thread, a long JavaScript task still delays the frame, as everything on that thread does
([Choosing a mode](/guide/start/modes)).

## Values set from JavaScript

`setValue`, a `PanResponder` drag and a JS-driven `Animated.event` write values from JavaScript.
The first such write moves the view's part of the graph to native. That write and every later one
are applied natively, with no React render of the component.

```tsx
const pan = useRef(new Animated.Value(0)).current;
const responder = PanResponder.create({
  onMoveShouldSetPanResponder: () => true,
  // A plain function: works on any component. The view still moves natively.
  onPanResponderMove: Animated.event([null, {dx: pan}], {useNativeDriver: false}),
  onPanResponderRelease: () => Animated.spring(pan, {toValue: 0, useNativeDriver: false}).start(),
});
```

`Animated.event` keeps the driver it asks for:

- `useNativeDriver: false` makes a function. It works on any component (`ScrollView`, `FlatList`, a
  `PanResponder`).
- `useNativeDriver: true` is read natively, with no JavaScript per event. It needs an `Animated`
  component (`Animated.ScrollView`).

## Any view

An `Animated` value works in the props and style of any view, not only `Animated.View`: a plain
`View`, an `Image`, a library's native component. It animates natively in the same way.

```tsx
const spin = useRef(new Animated.Value(0)).current;
const rotate = spin.interpolate({inputRange: [0, 1], outputRange: ['0deg', '360deg']});

<View style={{transform: [{rotate}]}} />
```

A component that checks or converts the prop in JavaScript first, such as `Text`'s `numberOfLines`,
still needs a plain value. This needs the Loom JS renderer.

## Reading values

`value.__getValue()` returns the value now, even while native animates it, with no listener:

```tsx
Animated.timing(x, {toValue: 300, duration: 500, useNativeDriver: false}).start();
// ...later, in a handler, mid-animation:
const where = x.__getValue(); // where the view is now
```

- **While native drives the value** (a running animation, or a native `Animated.event`), the
  read asks native for it, about a microsecond. With JavaScript on the main thread, native and
  JavaScript share the thread, so the read is a direct call: it is exactly what is on screen.
  With JavaScript on its own thread, the read waits at most for the frame step in progress, a
  few microseconds, and returns the latest frame.
- **Otherwise** JavaScript already has the value, and the read costs nothing extra.
- **`setValue(v)`** reads back `v` at once. It stops a running animation, and native applies
  the write on its next frame.
- **`stopAnimation()`** keeps the value native reached, so a read right after it is where the
  view stopped.

Interpolations and other derived values read through their inputs, so they are current too.

::: tip Think of a shop's display board
Without this, asking for the value is like reading a price list that was printed when the
animation started. Loom gives you a window onto the board itself: a glance, not a phone call.
:::

## What runs in JavaScript

`addListener` callbacks are asynchronous, as with React Native's native driver: native sends
each frame's value to JavaScript as an event. A listener can still set state or read the value.
An animation's finish callback and `stopAnimation(callback)` get the exact value from native.

`Animated.loop(...).start(callback)` calls `callback` when the last iteration ends. React Native
skips that callback for a native loop; Loom calls it.

A component that reads an animated value in its own render, rather than passing it to a view
prop, renders with the new value as it does on React Native.
