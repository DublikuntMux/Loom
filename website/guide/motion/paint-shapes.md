---
aside: false
---

# Shapes and text

Everything a draw list can contain besides SVG: shapes, lines, paths and text. Each one takes the [style options](/guide/motion/paint-style), and every number can be a [native value](/guide/motion/native-values).

Every shape is one call with an options object.

## `rect`, `roundRect` and `oval`

`x` and `y` default to 0; `w` and `h` are required. `roundRect` takes `radius`: a number, or
`[topLeft, topRight, bottomRight, bottomLeft]`. A radius larger than half the shorter side is
clamped.

## `circle`

`x` and `y` are the center, and `radius` is required.

## `line`

`x0`, `y0`, `x1` and `y1`. A line is only stroked.

## `arc`

`x`, `y` and `radius`, with `start` and `sweep` in degrees, clockwise from 3 o'clock. With
`center: true` the arc closes through the center, a pie slice.

## `path`

`d` is an SVG path string (`M L H V Q C S T A Z`, absolute or relative) or an array of segments such as
`['M', 0, 0]`. `rule` is `'nonzero'` (default) or `'evenodd'`.

## `text`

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

## `trim`

`trim: [start, end]` cuts the stroke to a part of the path's length, as fractions from 0 to 1. Both
can be native values, so `trim: [0, progress]` draws a path on as `progress` runs from 0 to 1. The
fill is not trimmed.

## `dash` and `dashOffset`

`dash: [on, off, ...]` dashes the stroke. A zero `on` with `cap: 'round'` draws dots. Animate
`dashOffset` to march the dashes along the path. `trim` and `dash` work together.
