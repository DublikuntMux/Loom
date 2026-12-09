---
aside: false
---

# Drawing with paint

`paint` lets you draw on a `View`: cards with gradients, glows, charts, small animations, anything made
of shapes. You describe the picture as a list of shapes, and Loom draws it natively on iOS and Android.
There is no extra library to install, and the picture is the same on both platforms. Turn on the `paint`
[feature](/reference/configuration#features) to use it.

## Your first drawing

```tsx
import {View} from 'react-native';
import {paint, roundRect} from 'react-native-loom';

const card = paint(({w, h}) => [
  roundRect({w, h, radius: 20, fill: '#4f7cff'}),
]);

export function Card() {
  return <View style={{width: 300, height: 180}} paint={card} />;
}
```

That is a blue rounded card. Three things to notice:

- `paint` takes a function and returns the drawing. Put it on a `View` with the `paint` prop.
- `w` and `h` are the width and height of the view, so the shape always fills it.
- The function returns a list. Shapes are drawn in order, so later ones sit on top of earlier ones.

## Add a gradient and a glow

```tsx
import {View} from 'react-native';
import {bleed, linear, paint, roundRect} from 'react-native-loom';

const card = paint(({w, h}) => [
  bleed(32),
  roundRect({
    w,
    h,
    radius: 20,
    fill: linear([0, 0], [w, h], ['#4f7cff', '#2b55e6']),
    shadow: {color: '#4f7cff', blur: 28},
  }),
]);

export function GlowCard() {
  return <View style={{width: 300, height: 180}} paint={card} />;
}
```

- `fill` takes a color, or a gradient like `linear`. This one runs from the top left to the bottom right.
- `shadow` draws a soft shadow under the shape. With no offset it looks like a glow.
- `bleed(32)` lets the drawing go 32 points past the edge of the view. Without it, the glow would be cut
  off at the edge of the box.

## Make it react to your finger

```tsx
import {View} from 'react-native';
import {circle, paint, useTouchSource} from 'react-native-loom';

export function Follow() {
  const touch = useTouchSource();
  const dot = paint(() => [circle({x: touch.x, y: touch.y, radius: 24, fill: '#ef476f'})]);
  return <View style={{width: 300, height: 300, backgroundColor: '#eee'}} paint={dot} />;
}
```

A red dot follows your finger. `touch.x` and `touch.y` are moving numbers: they change on their own as
you drag, and the dot follows them without your component re-rendering. [Making paint
move](/guide/motion/paint-interaction) explains moving numbers, the clock and more.

## How it works, in plain words

- The function you give `paint` runs once per render and returns a list of shapes. It does not run on
  every frame.
- Anything that should change over time is a moving number inside the list. Loom updates those
  natively every frame, so animations stay smooth even when JavaScript is busy.
- The drawing sits behind the view's children. Put shapes in `above([...])` to draw them in front.
- Painting does not change the view's layout, its touches or its accessibility.
- A view without `paint` costs nothing extra.

## Where you can use it

`paint` works on `View`, `Text`, `ScrollView` and `TextInput`. On a `Text` or `TextInput` the drawing is
behind and in front of the text. On a `ScrollView` it stays fixed to the box while the content scrolls.

::: tip TypeScript
Loom's props are opt-in types. `loom setup` adds them for you: it makes `tsconfig.json` extend
`./node_modules/.loom/tsconfig.json` ([Prop types](/reference/build-tools#prop-types)).
:::

## Where to go next

- [Shapes and text](/guide/motion/paint-shapes): everything you can draw.
- [Colors, gradients and shadows](/guide/motion/paint-style): fills, outlines, gradients, grouping and glow.
- [Making paint move](/guide/motion/paint-interaction): the clock, touch, taps, pressing shapes and device motion.
- [3D effects](/guide/motion/paint-3d): tilt, flip and peel.
- [SVG](/guide/motion/paint-svg): draw an SVG file and animate its parts.
- [Good to know](/guide/motion/paint-more): speed, limits and saving a picture.
