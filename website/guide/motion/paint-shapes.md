---
aside: false
---

# Shapes and text

Everything you can put in a drawing: rectangles, circles, lines, curves and text. Each one is a function
that takes an options object, and you list them inside `paint`:

```tsx
import {View} from 'react-native';
import {circle, paint, rect} from 'react-native-loom';

const art = paint(() => [
  rect({x: 20, y: 20, w: 120, h: 80, fill: '#ffd166'}),
  circle({x: 140, y: 100, radius: 40, fill: '#ef476f'}),
]);

export const Art = () => <View style={{width: 220, height: 160}} paint={art} />;
```

Positions are in points, measured from the top left corner of the view: `x` goes right, `y` goes down.
Every shape also takes the [color and style options](/guide/motion/paint-style) such as `fill`, `stroke`
and `shadow`.

## `rect`, `roundRect` and `oval`

A rectangle, a rectangle with rounded corners, and an ellipse that fits the same box.

- `w` and `h`: the size. Required.
- `x` and `y`: the top left corner. They default to 0.
- `radius` (`roundRect` only): the corner size. One number for all corners, or four numbers in the order
  top left, top right, bottom right, bottom left. It is capped at half the shorter side.

```tsx
roundRect({x: 10, y: 10, w: 200, h: 80, radius: 16, fill: '#06d6a0'})
```

## `circle`

- `x` and `y`: the center.
- `radius`: required.

```tsx
circle({x: 60, y: 60, radius: 30, fill: '#118ab2'})
```

## `line`

A straight line from one point to another. A line has no inside, so it only takes a `stroke`.

- `x0`, `y0`: where it starts. `x1`, `y1`: where it ends.

```tsx
line({x0: 10, y0: 10, x1: 200, y1: 80, stroke: {color: '#073b4c', width: 3}})
```

## `arc`

A piece of a circle: a ring segment, a gauge, a pie slice.

- `x`, `y`, `radius`: the circle it comes from.
- `start`: where it begins, in degrees, going clockwise from 3 o'clock.
- `sweep`: how many degrees it covers.
- `center: true`: close the shape through the center, which makes a pie slice.

```tsx
arc({x: 80, y: 80, radius: 60, start: -90, sweep: 240, stroke: {color: '#ef476f', width: 10, cap: 'round'}})
```

## `path`

Any shape you can describe with an SVG path.

- `d`: an SVG path string such as `'M 0 0 L 50 80 L 100 0 Z'`, or an array of segments like
  `[['M', 0, 0], ['L', 50, 80]]`.
- `rule`: `'nonzero'` (default) or `'evenodd'`, which decides what counts as inside when a path crosses
  itself.

```tsx
path({d: 'M 10 80 Q 60 0 110 80 T 210 80', stroke: {color: '#8338ec', width: 4}})
```

## `text`

One line of text, drawn as a shape. That means it can have a gradient fill, an outline, a shadow and
moving values like any other shape.

- `text`: the string.
- `x`, `y`: where it goes. `y` is the baseline, the line the letters sit on.
- `size`: in points. 14 by default.
- `weight`: 100 to 900. 400 by default.
- `align`: `'left'`, `'center'` or `'right'`, the side of `x` the text sits on.
- `family`: a font family name. The system font is used if you leave it out or it is not installed.

```tsx
import {linear, text} from 'react-native-loom';

text({
  x: 150, y: 40, text: 'Score', size: 28, weight: 700, align: 'center',
  fill: linear([0, 0], [300, 0], [[0, '#ff5e62'], [1, '#ffd200']]),
})
```

Good to know: the string is fixed when `paint` runs, so to change it, build a new `paint`. It is one line
and does not wrap, so use a normal `Text` view for paragraphs. Color emoji are not drawn.

## Draw a line on, bit by bit: `trim`

On a `path`, `trim: [start, end]` shows only a part of its stroke, as fractions from 0 to 1. Animate `end` from 0 to 1
and the line draws itself.

```tsx
import {clock, path} from 'react-native-loom';

path({d: 'M 10 80 Q 60 0 110 80 T 210 80', stroke: {color: '#8338ec', width: 4}, trim: [0, clock.loop(2000)]})
```

`clock.loop(2000)` is a number that runs from 0 to 1 every two seconds ([Making paint
move](/guide/motion/paint-interaction)). The fill is not trimmed.

## Dashed lines: `dash` and `dashOffset`

On a `path`, `dash: [on, off]` makes the stroke dashed. `dash: [0, 12]` with `cap: 'round'` on the stroke makes dots.
Animate `dashOffset` and the dashes march along the line. `trim` and `dash` work together.

```tsx
path({d: 'M 10 50 L 210 50', stroke: {color: '#333', width: 2}, dash: [8, 6]})
```
