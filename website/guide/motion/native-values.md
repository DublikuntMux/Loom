---
aside: false
---

# Scroll, pan and keyboard values

A native source is a value the UI thread produces: a scroll offset, a finger's pan, a pinch, the
keyboard height. Styles computed from it update natively in the same frame, without JavaScript and without a
React render. Collapsing headers, parallax and views riding on the keyboard need no animation library.

```tsx
import {useScrollSource, keyboard} from 'react-native-loom';

function Screen() {
  const scroll = useScrollSource();
  return (
    <>
      <ScrollView scrollSource={scroll}>{/* ... */}</ScrollView>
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

| Source | Values |
| --- | --- |
| `useScrollSource()`, given to a scroll view as `scrollSource` | `x`, `y`: the content offset. FlashList, LegendList and FlatList pass the prop to their scroll view. |
| `usePanSource()`, given to any view as `panSource` | `x`, `y`: the finger's translation (back to 0 on release); `active`: 1 while down. |
| `keyboard` | `height` in points (followed every frame, interactive dismiss included); `progress` from 0 to 1. |

A value combines with numbers and other values: `interpolate(inputs, outputs, {extrapolate})`
(`'clamp'`, the default, or `'extend'`), `add`, `subtract`, `multiply`, `divide`, `min`, `max`,
`clamp(low, high)`. It goes in paint that changes without a layout pass: `opacity`, border radii,
`shadowOpacity`, `shadowRadius`, `elevation`, or a transform operation: `translateX`, `translateY`,
`scale`, `scaleX`, `scaleY`, `rotate` (degrees). A transform that holds one runs natively as a whole,
so its other operations must be from that list too. Layout keys (`height`, `top`) are refused with an
error naming the component: they would need a layout pass every frame; use a transform.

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

<View style={{backgroundColor: compact.select('#1d9bf0', '#7c3aed')}} />
<Text style={{opacity: compact.and(keyboard.height.isBelow(1)).select(1, 0)}}>Title</Text>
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

`usePanSource({release})` decides what `x` and `y` do when the finger lifts. `'snap'` (the default)
returns them to 0 at once. `'spring'`, or a spring config, springs them natively from the finger's
speed, so a flick carries on the way it was going:

```tsx
const pan = usePanSource({release: {snapX: [-120, 0, 120]}});

<View panSource={pan} style={{transform: [{translateX: pan.x}]}} />
```

| Option | |
| --- | --- |
| `stiffness`, `damping`, `mass` | The spring. Defaults 170, 26, 1. |
| `snapX`, `snapY` | Resting points. The spring goes to the one the release velocity points at (where the view would be about 0.2 s later at that speed); without them it goes to 0. |

A finger that lands while the spring runs stops it where it is, and the drag continues from there.
The spring runs on the UI thread's display link with no JavaScript, at up to 120 Hz.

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
