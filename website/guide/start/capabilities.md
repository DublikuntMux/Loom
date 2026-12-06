---
title: What Loom can do
---

# What Loom can do

Loom is a renderer for React Native. Your app and its libraries stay as they are. Everything on this
page is extra, and you opt into each feature when you need it.

## Faster rendering

- **A leaner renderer.** React renders into Loom's own JS renderer, and each commit reaches native in
  one call. [The Loom JS renderer](/guide/rendering/js-renderer)
- **Folding.** Trees of `View` and `Text` compile into one block, so React does less work for each
  element. [Folding](/guide/rendering/folding)
- **JavaScript on the thread you choose.** On the main thread, a tap is handled and drawn in the same
  frame. On its own thread, heavy JavaScript never blocks a frame. [Choosing a mode](/guide/start/modes),
  [Instant updates](/guide/rendering/instant-updates)
- **Large updates that don't freeze the screen.** Updates inside a transition are split across
  frames. [Large updates](/guide/rendering/large-updates)
- **Text drawn off the main thread.** [Asynchronous text](/guide/rendering/async-text)

## State that updates views directly

Signals and stores you read like plain values. A value shown in a view updates that view without
rendering a component.

```tsx
const count = useLoomSignal(0);
<Pressable onPress={() => count.value++}>
  <Text>{count.value}</Text>
</Pressable>
```

[Why Loom state](/guide/state/), [Native updates](/guide/state/native)

## Lists

`LoomList` recycles rows and binds them to items in native code, so scrolling runs no JavaScript. It
supports per-item state, grids, masonry, sections, sticky rows, drag to reorder and `inverted`, and it
takes FlatList's props. [Why LoomList](/guide/lists/), [Coming from FlatList](/guide/lists/from-flatlist)

## Animation without animation code

- **Style transitions.** Add `transition` to a style and its changes animate natively. That includes
  `height: 'auto'` and a `Text`'s color. [Animating style changes](/guide/motion/style-transitions)

  ```tsx
  <View style={{height: open ? 'auto' : 0, overflow: 'hidden', transition: 300}} />
  ```

- **View transitions.** React's `<ViewTransition>` animates natively: enter, exit, update and shared
  elements, with timing set per class. [View transitions](/guide/motion/view-transitions)
- **Scroll, gesture, pointer and keyboard values.** Drive styles, layout and other props from the scroll
  offset, a drag, a pinch, a hovering pointer or the keyboard, every frame on the UI thread.
  Collapsing headers, parallax, sticky views, drag and drop, pinch to zoom and hover effects take no
  JavaScript per frame. For complex or custom gestures, use react-native-gesture-handler. [Scroll, gesture, pointer and keyboard values](/guide/motion/native-values)

  ```tsx
  const scroll = useScrollSource();
  <View style={{opacity: scroll.y.interpolate([0, 200], [1, 0])}} />
  ```

- **Interaction states.** `':pressed'`, `':focused'`, `':disabled'` and other state styles apply natively
  with zero renders. [Interaction states](/guide/motion/interaction-states)
- **Animated and Reanimated** run unchanged, Reanimated's layout animations included. An `Animated`
  value works on any view, not only `Animated.View`.
  [Animated](/guide/motion/animated), [Reanimated](/guide/motion/reanimated)

## Paint and warp

`paint` draws shapes, paths, gradients, text and images in a view from a small program, animated
natively and shared between views. [Drawing with paint](/guide/motion/paint)

```tsx
<View paint={paint(({w, h}) => [roundRect({w, h, radius: 12, fill: '#0a84ff'})])} />
```

`warp` bends a view and its children on the GPU: ripple, wave, pinch and `warp.curl`, which peels a
view back like a sticker. [Warping views](/guide/motion/warp)

## Layout and styling

- **Styles by available space.** `when` switches styles by the parent's size in the same frame as the
  layout. [Styles by available space](/guide/layout/available-space)
- **CSS math.** `vw`, `vh`, `calc()`, `clamp()` and `env()` for the safe area and the keyboard.
  [Viewport units, calc() and env()](/guide/layout/units-and-env)
- **Measuring text synchronously.** `measureText` gives the size a `Text` will have, without rendering
  it. [Measuring text](/guide/layout/measure-text)

## Startup

- **First-screen snapshots.** A cold launch draws the last first screen before JavaScript has loaded.
  [First-screen snapshots](/guide/startup/)
- **Screens that open at once.** Snapshot or prerender any screen, so a second visit shows its content
  immediately. [Screens that open at once](/guide/startup/screens)

## Performance tools

- **Performance reporter.** Launch timings, long frames by phase and a JavaScript profile, in release
  builds. [Performance reporter](/guide/tools/performance-reporter)
- **Jank reports.** Debug builds name what blocked the main thread, with source-mapped stacks.
  [Finding main-thread jank](/guide/tools/jank-reporter)

## Compatibility

Libraries work unchanged, including FlashList, LegendList, Reanimated and react-native-screens.
[Supported libraries](/guide/compatibility/libraries).
