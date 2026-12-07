---
aside: false
---

# Scroll, gesture, pointer and keyboard values

A native source is a value the UI thread produces: a scroll offset, a finger's pan, a pinch, the
keyboard height. Styles computed from it update natively in the same frame, without JavaScript and without a
React render. Collapsing headers, parallax and views riding on the keyboard need no animation library.

```tsx
import {useScrollSource, keyboard} from 'react-native-loom';

function Screen() {
  const scroll = useScrollSource();
  return (
    <>
      <ScrollView onScroll={scroll}>{/* ... */}</ScrollView>
      <View
        style={{
          opacity: scroll.y.interpolate([0, 200], [1, 0]),
          transform: [{translateY: scroll.y.multiply(-0.5).clamp(-80, 0)}],
        }}
      />
      <View style={{transform: [{translateY: keyboard.height.multiply(-1)}]}} />
    </>
  );
}
```

## Sources

A source is also an event handler: give it to the event prop that drives it, `onScroll` or
`onTouchStart`. Loom attaches it natively when the view mounts, before the first event, so it adds
no props to React Native's components. FlashList, LegendList and FlatList wrap `onScroll` in their
own handler; Loom still finds the source there.

To run your own handler in the same prop, or put two sources on one view, use `with`:

```tsx
<ScrollView onScroll={scroll.with(e => setAtTop(e.nativeEvent.contentOffset.y < 1))} />
<View onTouchStart={pan.with(gesture)} />
```

A source called from inside your own function (`onScroll={e => { scroll(e); ... }}`) works too, but
Loom only sees it at the first event, so it starts following from the frame after that.

### `useScrollSource()`

Give it to a scroll view as `onScroll`. `x` and `y` are the content offset.

### `usePanSource()`

Give it to any view as `onTouchStart`.

- `x`, `y`: the translation of the fingers' centroid, so a two-finger drag is a pan too. What they
  do on release is set by `release` ([On release](#on-release)).
- `vx`, `vy`: the velocity in points per second while the fingers are down; 0 at rest.
- `active`: 1 while a finger is down.
- `fingers`: how many fingers are down; 0 at rest.

```tsx
const pan = usePanSource({release: 'stay'});

// A card you drag and drop, tilting with the speed of the drag.
<View
  onTouchStart={pan}
  style={{transform: [{translateX: pan.x}, {translateY: pan.y}, {rotate: pan.vx.interpolate([-2000, 2000], [-12, 12])}]}}
/>
```

### `useGestureSource()`

Give it to any view as `onTouchStart`; with a pan source, `onTouchStart={pan.with(gesture)}`.

- `scale`: the pinch scale, 1 at rest.
- `rotation`: the two-finger rotation in degrees, 0 at rest.
- `focalX`, `focalY`: the point between the fingers (or under one finger), in the view.
- `pressed`: 1 while a finger is down on the view.
- `fingers`: how many fingers are down; 0 at rest.

They return to rest on release. Add `.spring()` to ease them back, and `pressed.timing()` gives a
hold progress. With `useGestureSource({release: 'stay'})` the scale and rotation stay where the
pinch left them, and the next pinch continues from there: a photo stays zoomed.


```tsx
const gesture = useGestureSource();

<View
  onTouchStart={gesture}
  style={{
    transform: [{scale: gesture.scale.spring()}, {rotate: gesture.rotation.spring()}],
    backgroundColor: gesture.pressed.timing({duration: 600}).interpolate([0, 1], ['#e5e7eb', '#f97316']),
  }}
/>
```

Taps and pressables inside the view keep working.

### `usePointerSource()`

A mouse, trackpad or stylus hovering over a view (iPad, Android with a mouse or stylus). Give it to
the view as `onPointerMove`.

- `x`, `y`: the pointer in the view's coordinates. They keep the last position after it leaves, so
  a hover effect can fade out where the pointer left.
- `inside`: 1 while the pointer is over the view.

```tsx
const pointer = usePointerSource();

<View onPointerMove={pointer} style={{opacity: pointer.inside.timing({duration: 150}).interpolate([0, 1], [0.6, 1])}} />
```

On a phone with no pointer, `inside` stays 0.

### `keyboard`

`height` in points, followed every frame (interactive dismiss included); `progress` from 0 to 1.

## Your own values

A source does not have to come from the platform. `createSource` makes one that your code, or a native
library, publishes numbers to. Each channel is a native value like `scroll.y`, so any prop can follow it
without JavaScript running per frame.

```tsx
import {useSource} from 'react-native-loom';

function Meter({level}: {level: number}) {
  const meter = useSource('app.meter', ['level']);
  meter.set('level', level); // publish from JavaScript, as often as you like
  return <View style={{width: meter.level.interpolate([0, 1], [20, 220])}} />;
}
```

The name finds the source from anywhere. A native library that publishes `app.meter` (in C++:
`loom::Source::create(runtime, "app.meter", 1)->set(0, value)`) drives the same source from its own thread, with
no JavaScript at all. Use `vendor.library.thing` names so two libraries never share one by accident: a name with a
different channel count than the existing source is an error.

`source.set(channel, value)` takes a channel name or number, or an object of several
(`source.set({x: 1, y: 2})`). `source.read(channel)` gives the current value.

`source.settle(channel, {to, velocity, snap})` lets the native frame loop move a channel by itself, as a spring,
until it rests (a new `set` stops it). It is how a pan source springs to a snap point on release.

### A source per view

Scroll offsets and pans belong to a view: each view that wants one produces its own. A native library can offer the
same for its views. `defineSourceKind` names the kind, its channels and the prop a source goes in:

```tsx
import {defineSourceKind} from 'react-native-loom';

const progress = defineSourceKind('acme.video', {channels: ['time', 'duration'], prop: 'progressSource'});

function Player() {
  const source = progress.use();
  return <VideoView progressSource={source} style={{width: source.time.divide(source.duration).multiply(300)}} />;
}
```

The library's native side hears which view produces the source and publishes into it
(`loom::SourceKind::define`), see [Supporting Loom](/guide/compatibility/supporting-loom#_7-native-values).

### Props of any library

You can bind a prop of a view from any library on npm. No change to the library is needed. The value
reaches the view as a prop update with a native commit, the way a layout length does:

```tsx
import LottieView from 'lottie-react-native';
import {asProp, useScrollSource} from 'react-native-loom';

function Check() {
  const scroll = useScrollSource();
  return (
    <>
      <ScrollView onScroll={scroll}>{/* ... */}</ScrollView>
      <LottieView
        source={require('./check.json')}
        progress={asProp(scroll.y.interpolate([0, 300], [0, 1]))}
      />
    </>
  );
}
```

The Lottie animation plays as you scroll, with the scroll offset read and the prop updated natively. The
library types its `progress` as a `number`, so `asProp` hands TypeScript the value as one; it changes nothing at
run time. It works for any number prop, and for colors with `interpolate` and color outputs
(`asProp<string>(...)`). A component that checks or
converts the prop in JavaScript first can't take one (`Text`'s `numberOfLines`). Without the Loom renderer
the prop gets its first value and stays there.

## Combining values

A value combines with numbers and other values: `interpolate(inputs, outputs, {extrapolate, easing})`,
`add`, `subtract`, `multiply`, `divide`, `min`, `max`, `clamp(low, high)`.

- `extrapolate` is `'clamp'` (the default, holding the end values) or `'extend'`.
- `easing` curves each segment, so the value doesn't move at a constant rate: `'ease'`, `'easeIn'`,
  `'easeOut'`, `'easeInOut'`, or a cubic bezier `[x1, y1, x2, y2]` as in CSS. It stays exactly in step
  with the input.

```tsx
scroll.y.interpolate([0, 150], [200, 60], {easing: 'easeOut'})
```

## 3D transforms

`rotateX`, `rotateY` and `perspective` take native values like the other transform operations, so a
card can tilt in 3D under a finger. Put `perspective` first:

```tsx
const pan = usePanSource({release: 'spring'});

<View
  onTouchStart={pan}
  style={{
    transform: [
      {perspective: 600},
      {rotateY: pan.x.interpolate([-200, 200], [-60, 60])},
      {rotateX: pan.y.interpolate([-200, 200], [40, -40])},
    ],
  }}
/>
```

## What a value drives

It drives:

- **Paint**, written in the same UI frame: `opacity`, border radii, `shadowOpacity`, `shadowRadius`,
  `elevation`, or a transform operation: `translateX`, `translateY`, `scale`, `scaleX`, `scaleY`,
  `rotate`, `rotateX` and `rotateY` (degrees), or `perspective`. A transform that holds one runs
  natively as a whole, so its other operations must be from that list too.
- **Layout lengths**: `width`, `height` and their min/max, `top`/`left`/`right`/`bottom`, `margin*`,
  `padding*`, `gap`, `flex`, `flexGrow`, `flexShrink`, `flexBasis`. Each change lays the view out again
  natively, so siblings and parents follow it, still with no JavaScript:

  ```tsx
  const scroll = useScrollSource();
  <View style={{height: scroll.y.interpolate([0, 150], [200, 60])}}>{/* header */}</View>
  ```

  Layout runs on Loom's worker, so a layout key lands a frame after paint, and each frame costs a
  layout pass of what moves (text measurements are cached, so it is usually small). For motion that
  only needs to look right, a transform stays the cheapest; use layout when the space really has to
  change.

  Don't resize a view that moves the scroll view driving it. A header above a scroll view that
  shrinks with `height` moves the scroll view up under the finger, which reads as a drag back, so a
  slow scroll makes the header shake in place. Put the header over the scroll view instead, with
  `position: 'absolute'` and a matching `paddingTop` on the content, or move it with a transform:

  ```tsx
  <View style={{flex: 1}}>
    <ScrollView onScroll={scroll} contentContainerStyle={{paddingTop: 200}}>{rows}</ScrollView>
    <View style={{position: 'absolute', top: 0, left: 0, right: 0, height: scroll.y.interpolate([0, 140], [200, 60])}} />
  </View>
  ```
- **Any other prop** a host view takes, such as `blurRadius` on an `Image` or a library view's
  `progress`. It reaches the view as a prop update with a native commit, like a layout length. A
  component that checks or converts the prop in JavaScript first (`Text`'s `numberOfLines`) can't take
  one.

Colors come from `interpolate` with color outputs, mixed per channel:

```tsx
<View style={{backgroundColor: scroll.y.interpolate([0, 200], ['#ffffff', '#1d9bf0'])}} />
```

That goes in `backgroundColor`, `borderColor` (and each side's), `shadowColor` and `tintColor`. A
color can't be combined with `add` and the others, and a number can't go in a color key.

Before the first native update a view shows its value with every source at 0.

## Conditions

`isAbove(n)`, `isBelow(n)` and `isBetween(low, high)` give a condition, combined with `and`, `or` and
`not`. `select(whenTrue, whenFalse)` picks between two numbers, values or colors:

```tsx
const compact = scroll.y.isAbove(50);

<>
  <View style={{backgroundColor: compact.select('#1d9bf0', '#7c3aed')}} />
  <Text style={{opacity: compact.and(keyboard.height.isBelow(1)).select(1, 0)}}>Title</Text>
</>
```

A JavaScript `scroll.y > 50 ? 1 : 0` runs once when the component renders, so it doesn't follow the
scroll; a condition does, on the UI thread.

## Smoothing

`timing()` and `spring()` make a value move to each new value instead of jumping there, on the UI
thread. They suit a condition flipping, a layout key that lands a frame later, or anything you want
to settle softly:

```tsx
opacity: compact.select(1, 0).timing({duration: 200, easing: 'easeOut'})
height: scroll.y.isAbove(50).select(60, 200).spring({damping: 20})
```

### `timing({duration, easing})`

Moves over `duration` ms (default 250) along `easing` (default `'easeInOut'`).

### `spring({stiffness, damping, mass})`

Springs from where it is, keeping its speed when the target changes again. Defaults 170, 26, 1.

On a color, either one moves the color's input, so the two colors cross-fade. The first value shows
at once; only changes after it move.

## Reading and listening

`get()` reads a value now, anywhere: an event handler, an effect, a plain function. A condition reads
`true` or `false`, a color a CSS color; `timing` and `spring` read their target.

```tsx
onPress={() => {
  if (scroll.y.get() > 400) listRef.current?.scrollToOffset({offset: 0});
}}
```

`addListener(listener)` calls `listener` when the value changes and returns `{remove()}`. It runs at
most once per JavaScript task with the latest value, so a slow listener never falls behind. On a raw
source that is about once a frame, like an `onScroll` handler; on a condition it runs only when the
condition flips, which makes it cheap:

```tsx
useEffect(() => {
  const sub = scroll.y.isAbove(50).addListener(past => setShowTitle(past));
  return () => sub.remove();
}, [scroll]);
```

## On release

`usePanSource({release})` decides what `x` and `y` do when the finger lifts:

- `'snap'` (the default) returns them to 0 at once.
- `'stay'` keeps them where the finger left them, and the next drag continues from there.
- `'spring'`, or a spring config, springs them natively from the finger's speed, so a flick
  carries on the way it was going:

```tsx
const pan = usePanSource({release: {snapX: [-120, 0, 120]}});

<View onTouchStart={pan} style={{transform: [{translateX: pan.x}]}} />
```

### `stiffness`, `damping`, `mass`

The spring. Defaults 170, 26, 1.

### `snapX`, `snapY`

Resting points. The spring goes to the one the release velocity points at (where the view would be
about 0.2 s later at that speed); without them it goes to 0.

A finger that lands while the spring runs stops it where it is, and the drag continues from there.
The spring runs on the UI thread's display link with no JavaScript, at up to 120 Hz.

## Combining gestures

Most apps' gestures are one input gated by another, and conditions express that with no extra API:

```tsx
// Drag only after a long press.
const armed = gesture.pressed.timing({duration: 400}).isAbove(0.99);
transform: [{translateX: pan.x.multiply(armed)}]

// Two-finger drag only.
transform: [{translateY: pan.y.multiply(pan.fingers.isAbove(1))}]

// Ignore small movements.
transform: [{translateX: pan.x.isBetween(-10, 10).select(0, pan.x)}]
```

## What this is for

These sources aim to cover what most apps need from gestures with nothing to learn beyond values:
collapsing headers, drags that snap, spring or stay, swipe to dismiss, pinch to zoom, hold
progress and hover effects. They run natively in the same frame and work on any view.

They don't arbitrate between gestures: which one wins when two compete, a pan that stops its
parent from scrolling, gestures that wait for another to fail, or per-finger tracking. For
anything complex or custom like that, use
[react-native-gesture-handler](https://docs.swmansion.com/react-native-gesture-handler/). It runs
on Loom unchanged, and the two work side by side.

## Sticky views

`position: 'sticky'` pins a view inside the nearest scroll view, at any depth, as on the web:

```tsx
<View>
  <Text style={{position: 'sticky', top: 0, ':stuck': {backgroundColor: '#F9A826'}}}>Section</Text>
  {rows}
</View>
```

- `top` (or `bottom`, or `left`/`right` in a horizontal scroll view) is the distance from the edge it
  pins at. It does not move the view in layout. Without one it pins at the top.
- It stays inside its parent: it scrolls away with the end of its section.
- It works inside FlashList, LegendList and FlatList rows; `stickyHeaderIndices` is not needed.
- It draws over the content scrolling under it (as `zIndex: 1` among its siblings unless it sets one).
- `':stuck'` styles it while pinned. Loom moves it with a transform, so it cannot have its own, and its
  `transition` never animates that movement.

It needs the Loom JS renderer, on iOS and Android.
