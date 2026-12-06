---
aside: false
---

# Fills, strokes and gradients

How a shape is filled, outlined and lit, and how shapes are grouped and layered.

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
