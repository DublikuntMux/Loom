---
aside: false
---

# SVG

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

## `parts`

An element with an `id` can be moved by native values. Name it in `parts` with `rotate`,
`translate`, `scale`, `alpha` or `origin` (the center of the element by default), or give the
shapes inside it `trim`, `dash`, `dashOffset`, `fill` or `stroke`. An id the document does not have
throws an error that lists the ids it does have. `svg.info(source)` returns the same list with the
document's size.

## What is drawn

Shapes (`rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`, `path` with arcs), `g`, `use`,
linear and radial gradients, `transform`, `opacity`, `fill`, `stroke` with its width, cap, join and
dash array, and `fill-rule`. A skewed transform, text, images, masks, clip paths, filters and CSS
classes are not drawn. A radial gradient on a shape that is not square is drawn circular.
