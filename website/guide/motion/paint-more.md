---
aside: false
---

# Paint: good to know

Things worth knowing once your drawings work: how to keep them cheap, a few limits, and how to save a
picture.

## Slow it down to save work: `fps`

A drawing that moves is redrawn every screen frame. For slow motion like a floating glow, that is more
than you need:

```tsx
import {paint, circle, clock} from 'react-native-loom';

paint(() => [circle({x: clock.loop(8000).lerp(0, 300), y: 40, radius: 20, fill: '#fff'})], {fps: 30})
```

`{fps: 30}` redraws at most 30 times a second, for a fraction of the cost.

A view that is off screen, hidden, or scrolled out of its list draws nothing, and starts again when it
comes back. After a second off screen it also gives its drawing memory back.

## Built once by the compiler

Building a drawing costs JavaScript time: your function runs, and every shape and option is checked.
With Loom's Babel plugin you do not need to hoist a `paint` out of your component yourself. A `paint(...)`
that reads nothing from the component is built once, the first time it is needed, and reused on every
render:

```tsx
import {View} from 'react-native';
import {paint, roundRect} from 'react-native-loom';

export function Card() {
  // Built once, not on every render.
  const card = paint(({w, h}) => [roundRect({w, h, radius: 20, fill: '#4f7cff'})]);
  return <View style={{width: 300, height: 180}} paint={card} />;
}
```

What a drawing may read and still be built once: `w` and `h`, anything declared inside it, imports, and
`const` values and functions at the top of the file. A drawing that reads a prop, a hook result (such as a
touch source) or any other value from the component is built where you wrote it, as before, so wrap it in
`useMemo` if it is large. A drawing that uses `Math.random()`, `Date` or `this` is also left alone.

A `paint` at the top level of a file is built when the file loads. Inside a component it is built only when
the screen first shows, so prefer writing it in the component.

## Still shapes are free

Shapes that never move are drawn once and reused while the others animate. A scene with a big still
background and a few moving shapes costs about the moving shapes. Views that draw the same `paint` at the
same size share that work too.

## Save a picture: `toImage`

```tsx
import {toImage} from 'react-native-loom';

const {uri, width, height} = await toImage(card, {width: 600, height: 400, scale: 2, format: 'png'});
```

It renders a `paint` to a file, including its bleed. `format` is `'png'` (default) or `'jpeg'`
(with `quality`). Moving numbers are saved as they are at that moment.

## Limits

- **Text is one line.** It does not wrap, and it is not pressable (put a shape behind it). Use a `Text`
  view for paragraphs.
- **It draws shapes, not scenes.** There are no models, cameras or lighting. Tilting and flipping groups is
  covered in [3D effects](/guide/motion/paint-3d).
- **It does not bend the view's children.** That is [warp](/guide/motion/warp).
- **A press ignores `trim` and `dash`:** the whole path is pressed.
- **Without the Loom renderer** the `paint` prop is ignored.
- On Android, reusing still shapes needs Android 10 or later. Older versions draw everything each frame.

How it works inside is in [Paint and warp](/architecture/paint).
