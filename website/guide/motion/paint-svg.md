---
aside: false
---

# SVG

Have an SVG from a designer? `svg(source)` draws it inside a `paint`, and you can move its parts. The
SVG becomes the same native shapes you would write by hand, so it draws fast and costs nothing per
frame.

```tsx
import {View} from 'react-native';
import {clock, paint, svg} from 'react-native-loom';

const source = `<svg viewBox="0 0 100 100">
  <g id="wheel"><circle cx="50" cy="50" r="40" fill="none" stroke="#4f7cff" stroke-width="6"/>
  <line x1="50" y1="50" x2="50" y2="14" stroke="#4f7cff" stroke-width="6"/></g>
</svg>`;

const art = paint(() => svg(source, {parts: {wheel: {rotate: clock.mul(90)}}}));

export const Wheel = () => <View style={{width: 160, height: 160}} paint={art} />;
```

`source` is the SVG as a string. The picture fills the view and keeps its proportions. To place it in a
box instead, pass `x`, `y`, `w` and `h`, and set `fit` to `'contain'` (default), `'cover'` or `'fill'`.

## Moving a part: `parts`

Give an element an `id` in the SVG (`<g id="wheel">`), then name it in `parts` to move it:

- `rotate`, `translate`, `scale`, `alpha`: turn, move, resize or fade the element. `origin` is the point it
  turns around (the middle of the element by default).
- `trim`, `dash`, `dashOffset`, `fill`, `stroke`: change the shapes inside it, for example to draw a
  line on bit by bit.

```tsx
svg(source, {parts: {wave: {trim: [0, clock.loop(2400)]}}})
```

If you name an `id` that is not in the SVG, you get an error that lists the ids it does have.
`svg.info(source)` returns that list and the SVG's size.

## What is drawn

Shapes (`rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`, `path` with arcs), groups (`g`) and
`use`, linear and radial gradients, `transform`, `opacity`, `fill`, `stroke` with width, caps, joins and
dashes, and `fill-rule`.

Not drawn: skewed transforms, text, images, masks, clip paths, filters and CSS classes. A radial gradient
on a shape that is not square is drawn round. If the SVG uses text, convert it to outlines first.
