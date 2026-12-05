---
aside: false
---

# Drawing with paint

`paint` is a prop on `View` that draws shapes, gradients and glow behind and in front of its
children. It is a small built-in canvas: one view, a draw list, and no extra library. Numbers and
colors in the list can be [native values](/guide/motion/native-values), so a ripple that follows your
finger or a border that spins runs on the UI thread with no JavaScript per frame.

Loom draws the list with the platform's own graphics: Metal on iOS and the hardware canvas on
Android. Both read the same frame of numbers, so a shape lands on the same pixels on both.

```tsx
import {View, Text} from 'react-native';
import {paint, roundRect, linear, bleed, useTouchSource, each, circle, above, color} from 'react-native-loom';

function Card() {
  const touch = useTouchSource();
  const card = paint(({w, h}) => [
    bleed(32),
    roundRect({w, h, radius: 20, fill: linear([0, 0], [w, h], ['#1e2a4a', '#0f1420']), shadow: {color: '#61dafb', blur: 28}}),
    above([
      each(touch.taps.life(700), tap =>
        circle({
          x: tap.x,
          y: tap.y,
          radius: tap.age.progress(700).lerp(0, 120),
          fill: color('#61dafb').alpha(tap.age.progress(700).fade(0.35)),
        }),
      ),
    ]),
  ]);
  return (
    <View style={{width: 300, height: 180}} paint={card}>
      <Text>Tap me</Text>
    </View>
  );
}
```

Add `react-native-loom/props` to your TypeScript types to get the `paint` prop on `View`.

## How it works

`paint(build)` calls `build` once per render with the view's size and returns the draw list. The
list is plain data: `build` does not run again per frame. Anything that should move is a native
value inside the list.

- `w` and `h` are native values holding the view's laid-out size. Use `w.div(2)`, not `w / 2`.
- JavaScript cannot add `+` to a native value, so native values have methods: `add`, `sub`, `mul`,
  `div`, `min`, `max`, `clamp`, `mod`, `interpolate`, `select`, `timing` and `spring`, plus `lerp`,
  `progress`, `loop` and `fade` for fractions and times (`loop(ms)` starts over every `ms`).
- A Loom signal can go anywhere a number can, as a value or as an operand (`w.mul(level)`). Its value is pushed to the UI thread when it changes.
- The paint draws behind the children, or in front with `above([...])`. It does not change layout,
  touch handling or accessibility.
- A view with `paint` is never flattened away. A view without it pays nothing.

## Shapes

Every shape is one call with an options object.

### `rect`, `roundRect` and `oval`

`x` and `y` default to 0; `w` and `h` are required. `roundRect` takes `radius`: a number, or
`[topLeft, topRight, bottomRight, bottomLeft]`. A radius larger than half the shorter side is
clamped.

### `circle`

`x` and `y` are the center, and `radius` is required.

### `line`

`x0`, `y0`, `x1` and `y1`. A line is only stroked.

### `arc`

`x`, `y` and `radius`, with `start` and `sweep` in degrees, clockwise from 3 o'clock. With
`center: true` the arc closes through the center, a pie slice.

### `path`

`d` is an SVG path string (`M L H V Q C S T Z`, absolute or relative) or an array of segments such as
`['M', 0, 0]`. `rule` is `'nonzero'` (default) or `'evenodd'`.

## Style options

Shapes take the same options.

### `fill`

A color, or a gradient from `linear`, `radial` or `sweep`.

### `stroke`

`{color, width, cap, join}`. `color` can be a gradient. `cap` is `'butt'`, `'round'` or
`'square'`, and `join` is `'miter'`, `'round'` or `'bevel'`.

### `shadow`

`{color, blur, dx, dy}`. `blur` is a CSS blur radius in points. The shadow is cast by the shape and
drawn under it, which makes a glow.

### `opacity` and `blend`

`opacity` is 0 to 1. `blend` is `'normal'`, `'plus'`, `'screen'` or `'multiply'`, and applies to the
whole shape against what is below it.

## Gradients and colors

### `linear(from, to, stops)`

`from` and `to` are `[x, y]`.

### `radial(center, radius, stops)`

A circle of color fading outward from `center`.

### `sweep(center, stops, start)`

A color wheel around `center`, starting at `start` degrees.

### Stops

A list of colors is spread evenly. Use `[position, color]` for exact positions, with `position` from
0 to 1. A single stop is a plain color.

### `color(value).alpha(n)`

A color with an alpha from 0 to 1, where `n` can be a native value. `color(value).mix(other, t)`
blends two colors.

## Groups, bleed and above

### `group(options, items)`

Draws `items` together under `alpha`, `translate`, `scale`, `rotate` (degrees) and `origin`, with
an optional `clip` that is a `rect`, `roundRect` or `circle`.

### `bleed(n)`

How far, in points, the paint may draw outside the view's box. `bleed(top, right, bottom, left)`
sets each side. A glow needs it. The limit is 512.

An ancestor with `overflow: 'hidden'` still clips the paint. Touches stay on the view's own box.

### `above(items)`

The items are drawn in front of the children.

## Touch and time

### `useTouchSource()`

Returns the touch on the view that holds the paint: `x`, `y`, `down` (1 while a finger is down),
`vx` and `vy` (points per second), and two lists. Paint only observes touches: the view's children
and handlers behave as without it.

### `touch.taps` and `touch.trail`

`each(list, build)` draws the body once per entry. `taps` has one entry per touch-down, the last 8.
`trail` holds the recent positions while touching, the last 48. Entries are newest first and leave
the list after their `life`, one second unless you call `.life(ms)`. `.max(n)` limits how many are
drawn. In the body, `entry.x`, `entry.y`, `entry.age` (seconds), `entry.index` and `entry.count`
are native values.

### `clock`

Seconds since the view first drew. A paint that reads it redraws every frame, and stops when it no
longer reads anything that moves.

## With Reanimated and Gesture Handler

A view with `paint` is an ordinary view, so it can be an `Animated.View`: Reanimated transforms, opacity and
size animations move and resize the paint with the view, and the paint always draws at the size the
view has on screen.

Wrap it in a `GestureDetector` as usual. The paint keeps reading `useTouchSource()` while a pan, a
scroll or any other gesture runs, and the touch ends when the finger lifts.

A Reanimated shared value is not a native value of the paint, so it cannot go inside the draw list.
Copy it into a Loom signal with `useAnimatedReaction` and `scheduleOnRN` (one JavaScript hop per
change), or drive the paint with `clock`, `timing`, `spring` and the touch values, which need none.

## Saving an image

`toImage(paint, {width, height, scale, format, quality})` renders a paint to a file, with its bleed
included. It resolves to `{uri, width, height}` in pixels. Native values are sampled as they are at
that moment. `format` is `'png'` (default) or `'jpeg'`.

## What it does not do

- It does not draw text. Put `Text` views on top.
- It does not warp or distort the view's own children, as a shader would.
- Shapes cannot be touched. Use the touch values and draw in response.
- On a build without the Loom renderer the prop is ignored and the helpers return nothing.
