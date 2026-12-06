---
aside: false
---

# Colors, gradients and shadows

How shapes are filled, outlined, lit and grouped. Every shape from [Shapes and text](/guide/motion/paint-shapes)
takes these options.

```tsx
import {View} from 'react-native';
import {paint, roundRect} from 'react-native-loom';

const badge = paint(({w, h}) => [
  roundRect({
    w,
    h,
    radius: 16,
    fill: '#fff',
    stroke: {color: '#4f7cff', width: 3},
    shadow: {color: '#00000030', blur: 12, dy: 6},
  }),
]);

export const Badge = () => <View style={{width: 200, height: 100}} paint={badge} />;
```

## `fill`

What goes inside the shape: a color like `'#ff0'` or `'rgba(0,0,0,0.5)'`, or a gradient (below).

## `stroke`

The outline: `{color, width, cap, join}`.

- `color`: a color or a gradient.
- `width`: in points.
- `cap`: how the ends of a line look: `'butt'` (flat), `'round'` or `'square'`.
- `join`: how corners look: `'miter'` (sharp), `'round'` or `'bevel'`.

## `shadow`

`{color, blur, dx, dy}`: a soft shadow that the shape casts, drawn underneath it. `blur` is how soft it
is, `dx` and `dy` move it. With no `dx` and `dy` and a bright color it becomes a glow. A glow needs
[`bleed`](#bleed-n) so it is not cut off.

## `opacity` and `blend`

`opacity` goes from 0 (invisible) to 1. `blend` changes how the shape mixes with what is under it:
`'normal'`, `'plus'` (adds light, good for glows), `'screen'` or `'multiply'`.

## Gradients

A gradient is a smooth blend between colors. Use it anywhere a color goes, in `fill` or in a stroke's
`color`.

### `linear(from, to, stops)`

A blend along a line. `from` and `to` are `[x, y]` points.

```tsx
linear([0, 0], [200, 0], ['#ff5e62', '#ffd200'])   // left to right
```

### `radial(center, radius, stops)`

A circle of color that fades outward from `center`.

```tsx
radial([100, 100], 80, ['#fff', '#4f7cff'])
```

### `sweep(center, stops, start)`

Colors that go around `center` like a color wheel, starting at `start` degrees.

### Color stops

`stops` is the list of colors. A plain list spreads the colors evenly. To place them exactly, use
`[position, color]` pairs with `position` from 0 to 1: `[[0, '#fff'], [0.7, '#4f7cff'], [1, '#000']]`.

### `color(value).alpha(n)`

The same color with transparency `n` from 0 to 1. `color(value).mix(other, t)` blends two colors, and
`t` can be a moving number so the color changes over time.

## Groups

### `group(options, items)`

Draws several shapes together and lets you move, scale, rotate or clip them as one.

- `translate: [x, y]`: move the group.
- `scale`: make it bigger or smaller. `rotate`: turn it, in degrees. `origin: [x, y]`: the point it turns
  and scales around.
- `alpha`: fade the whole group.
- `clip`: cut the group to a `rect`, `roundRect` or `circle`.
- `rotateX` and `rotateY`: tilt it in 3D. See [3D effects](/guide/motion/paint-3d).

```tsx
import {circle, group, paint, roundRect} from 'react-native-loom';

paint(() => [
  group({translate: [100, 100], rotate: 20}, [
    roundRect({x: -60, y: -30, w: 120, h: 60, radius: 12, fill: '#4f7cff'}),
    circle({radius: 10, fill: '#fff'}),
  ]),
]);
```

## Drawing past the edge, and in front

### `bleed(n)`

Normally a drawing is cut at the edge of its view. `bleed(n)` lets it go `n` points past the edge. You
need it for glows and shadows. `bleed(top, right, bottom, left)` sets each side, and the largest allowed
value is 512.

Good to know: a parent with `overflow: 'hidden'` still cuts the drawing, and touches still only land on
the view's own box.

### `above(items)`

Draws the items in front of the view's children. Use it for things that should sit on top of the content,
like a tap ripple or a highlight.
