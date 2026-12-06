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

Extend Loom's types in `tsconfig.json` to get the `paint` prop on `View` ([Prop types](/reference/build-tools#prop-types)).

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

`d` is an SVG path string (`M L H V Q C S T A Z`, absolute or relative) or an array of segments such as
`['M', 0, 0]`. `rule` is `'nonzero'` (default) or `'evenodd'`.

### `text`

`text({x, y, text, size, weight, align, family, fill, stroke})` draws one line of text with its
baseline at `y`. `size` is in points (default 14), `weight` is 100 to 900 (default 400), `align` is
the side of `x` the text sits on (`'left'`, `'center'` or `'right'`), and `family` is a font family
name (the system font when omitted or not installed).

```tsx
text({x: 150, y: 40, text: 'Score', size: 28, weight: 700, align: 'center',
  fill: linear([0, 0], [300, 0], [[0, '#ff5e62'], [1, '#ffd200']])})
```

The text is drawn from the font's outlines, so it takes gradients, strokes, shadows, native values for
`x`, `y`, `size` and `weight`, and group transforms like any other shape. The string is fixed when
`paint()` runs; to change it, build a new program. It is one line of up to 512 characters: it does not
wrap or truncate, so use a `Text` view for that. Color emoji are not drawn. A stroked outline shows
the overlapping contours some variable fonts have.

### `trim`

`trim: [start, end]` cuts the stroke to a part of the path's length, as fractions from 0 to 1. Both
can be native values, so `trim: [0, progress]` draws a path on as `progress` runs from 0 to 1. The
fill is not trimmed.

### `dash` and `dashOffset`

`dash: [on, off, ...]` dashes the stroke. A zero `on` with `cap: 'round'` draws dots. Animate
`dashOffset` to march the dashes along the path. `trim` and `dash` work together.

## SVG

`svg(source, options)` draws an SVG document as shapes. The source is parsed once and cached, and
what comes out is the same shapes, gradients and groups a hand-written paint holds, so it draws
natively and costs nothing per frame.

```tsx
import {paint, svg, clock} from 'react-native-loom';

<View
  style={{height: 200}}
  paint={paint(() =>
    svg(source, {
      parts: {
        wheel: {rotate: clock.mul(90)},
        wave: {trim: [0, clock.loop(2400)]},
      },
    }),
  )}
/>;
```

The document fills the view and keeps its aspect ratio. `x`, `y`, `w` and `h` place it in a box
instead, and `fit` is `'contain'` (default), `'cover'` or `'fill'`.

### `parts`

An element with an `id` can be moved by native values. Name it in `parts` with `rotate`,
`translate`, `scale`, `alpha` or `origin` (the center of the element by default), or give the
shapes inside it `trim`, `dash`, `dashOffset`, `fill` or `stroke`. An id the document does not have
throws an error that lists the ids it does have. `svg.info(source)` returns the same list with the
document's size.

### What is drawn

Shapes (`rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`, `path` with arcs), `g`, `use`,
linear and radial gradients, `transform`, `opacity`, `fill`, `stroke` with its width, cap, join and
dash array, and `fill-rule`. A skewed transform, text, images, masks, clip paths, filters and CSS
classes are not drawn. A radial gradient on a shape that is not square is drawn circular.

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

`rotateX` and `rotateY` (degrees) tilt the group in 3D about its `origin`: 0 is flat, 90 is
edge-on and 180 is turned over, so a card flips by animating `rotateY` from 0 to 180. The tilt is
seen straight on, without perspective: shapes squash and shear, and a rectangle stays a
parallelogram. For a tilt with perspective, put the paint on a view and tilt the view:

```tsx
const pan = usePanSource({release: 'spring'});

<View
  onTouchStart={pan}
  paint={card}
  style={{transform: [{perspective: 600}, {rotateY: pan.x.interpolate([-200, 200], [-60, 60])}]}}
/>
```

The view's transform takes native values for `rotateX`, `rotateY` and `perspective`, so the tilt
follows a gesture or a scroll with no JavaScript (see [native values](/guide/motion/native-values)).
`clock` belongs to paint and cannot drive a style.

### `bleed(n)`

How far, in points, the paint may draw outside the view's box. `bleed(top, right, bottom, left)`
sets each side. A glow needs it. The limit is 512.

An ancestor with `overflow: 'hidden'` still clips the paint. Touches stay on the view's own box.

### `above(items)`

The items are drawn in front of the children.

## Frames per second and off-screen views

A paint that animates redraws every display frame. `paint(build, {fps: 30})` redraws it at most 30
times a second, which is enough for slow ambient motion and costs a fraction of the work. A view
that is off screen, hidden, or scrolled out of its list draws nothing, and starts again when it
comes back. After a second off screen it also gives back the memory of its drawing surfaces, which
it allocates again when it returns.

## Constant shapes are drawn once

The longest run of shapes in a paint that read no native value (no clock, touch, size or list) is
drawn once and reused while the others animate, in its place in the drawing order. A paint with a
large static scene and a few moving shapes costs about the moving shapes. On Android this needs
Android 10 or later; older versions draw everything each frame. On Android the run is also kept as
a texture, up to a memory limit, so a screen of painted views costs a texture draw each, not their
shapes. The texture is made at the view's on-screen scale, so a painted view that is pinched, zoomed or scaled by a transform stays sharp; it is made again only when the scale grows past what it was made for.

## Views that share a paint

Views that draw the same paint at the same size share the work. On iOS a paint with no moving
shapes is drawn once into one image that every such view shows; the images are held in memory up to
a limit and released when the system warns about memory. On Android the constant shapes of a paint
are recorded once and every such view replays them.

## Which components can paint

`paint` works on `View`, `Text`, `ScrollView` and `TextInput`, on both platforms, and so does
[`warp.curl`](/guide/motion/warp#warp-curl). On a `Text` and a
`TextInput` the paint is behind and in front of the text. On a `ScrollView` it stays fixed to the
view's box while the content scrolls.

## Pressing shapes

Any shape or group takes `onPress`, `onPressIn` and `onPressOut`. Each gets `{x, y}`, the point in the view in points.

```tsx
paint(() => [
  circle({x: 70, y: 70, radius: 40, fill: '#f5a623', onPress: () => open()}),
  group({translate: [150, 200], onPress: () => select('card')}, [
    roundRect({x: -80, y: -30, w: 160, h: 60, radius: 12, fill: '#4a90e2'}),
    circle({radius: 18, fill: '#fff', onPress: () => select('dot')}),
  ]),
]);
```

The topmost shape under the finger that has a handler, or sits in a group that has one, is pressed.
Its own handler runs first, then its groups', innermost first. A shape with no handler and no
handling group lets the press through to the shapes under it. Shapes in front of the children
(`above`) are tested before shapes behind them.

`onPressIn` runs when the finger goes down on the shape. `onPress` runs when it lifts on the shape it
went down on. `onPressOut` runs when it lifts anywhere, or the touch is cancelled.

A filled shape is pressed anywhere inside it, including its stroke. A line, or a shape with no fill,
is pressed within its stroke width, and at least 6 points. Groups apply their `translate`, `scale`
and `rotate`, and `clip` limits where a press lands. Paint hits are found natively from the program as
drawn now, so shapes that move by a native value are pressed where they are on screen.

The press is observed like the touch values: the view's children and its own touch handlers work
as without it. A view that uses it observes touches only while a handler exists.

## Touch and time

### `useTouchSource()`

Returns the touch on the view that holds the paint: `x`, `y`, `down` (1 while a finger is down),
`vx` and `vy` (points per second), and two lists. Paint only observes touches: the view's children
and handlers behave as without it.

### `createTouchSource()`

`useTouchSource` outside a component.

### `touch.taps` and `touch.trail`

`each(list, build)` draws the body once per entry. `taps` has one entry per touch-down, the last 8.
`trail` holds the recent positions while touching, the last 48. Entries are newest first and leave
the list after their `life`, one second unless you call `.life(ms)`. `.max(n)` limits how many are
drawn. In the body, `entry.x`, `entry.y`, `entry.age` (seconds), `entry.index` and `entry.count`
are native values.

### `clock`

Seconds since the view first drew. A paint that reads it redraws every frame, and stops when it no
longer reads anything that moves.

### `noise(x, y?)`

Smooth noise from -1 to 1 of one number or two, computed on the UI thread. `noise(clock.mul(0.8))`
drifts without repeating in a way the eye picks up, which is what a wobble, a flicker or a floating
particle wants. Add a second number to walk through a 2D field.

### `useMotionSource()`

The device's motion as native values, with no JavaScript per sample. The sensors run while the
component is mounted and stop after the last one unmounts.

- `gravity.x`, `gravity.y`, `gravity.z`: the direction of gravity in g, in the device's axes. Upright
  in portrait is `y = -1`, face up is `z = -1`. Tilting the phone right gives a positive `x`.
- `rotation.x`, `rotation.y`, `rotation.z`: the rotation rate in rad/s.
- `shake`: 0 at rest, above 1 for a hard shake, falling back within a second.

```tsx
const motion = useMotionSource();
const level = paint(({w, h}) => [
  circle({x: w.div(2).add(motion.gravity.x.mul(w.div(2.4))), y: h.div(2), radius: 14, fill: '#ef476f'}),
]);
```

The values are the device's axes, not the screen's, so they do not turn with the screen's
orientation. A device without the sensor reads 0.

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

- Text is one line, from outlines. It does not wrap, and it is not pressable: put a shape behind it. Use `Text` views for paragraphs.
- It does not warp or distort the view's own children: that is [warp](/guide/motion/warp), which also peels a view back like a sticker with `warp.curl`.
- It has no scenes: no camera, depth buffer or models. `rotateX` and `rotateY` tilt a group; for more, use a graphics library such as Skia or WebGPU.
- A press ignores a path's `trim` and `dash`: the whole path is pressed.
- On a build without the Loom renderer the prop is ignored and the helpers return nothing.
