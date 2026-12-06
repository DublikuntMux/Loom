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

More on the canvas: [Shapes and text](/guide/motion/paint-shapes), [SVG](/guide/motion/paint-svg), [Fills, strokes and gradients](/guide/motion/paint-style) and [Touch, time and motion](/guide/motion/paint-interaction).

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

## Which components can paint

`paint` works on `View`, `Text`, `ScrollView` and `TextInput`, on both platforms, and so does
[`warp.curl`](/guide/motion/warp#warp-curl). On a `Text` and a
`TextInput` the paint is behind and in front of the text. On a `ScrollView` it stays fixed to the
view's box while the content scrolls.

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
