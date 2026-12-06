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

## Built when your app is built

Building a drawing costs JavaScript time: your function runs, and every shape and option is checked.
Loom's Babel plugin does that work for you when the app is built, wherever it can. You do not change your
code.

- **A drawing made only of fixed values is built by the compiler.** The app ships the finished drawing, so
  at run time there is nothing to build, even if you wrote the drawing inside a component, and even if it
  uses loops. Fixed values are numbers, strings and colors, `w` and `h`, `clock`, `const`s, and small helper
  functions in the same file that only build shapes.
- **A drawing that also reads something that changes is still a function, but only the changing part
  runs.** If one shape uses a prop or a touch value, that shape is built at run time. Every other shape,
  gradient and group in the same drawing is built by the compiler.
- **A drawing that reads constants from other files is built once, the first time it is needed,** instead of on
  every render.

```tsx
import {View} from 'react-native';
import {circle, paint, roundRect, useTouchSource} from 'react-native-loom';

const RADIUS = 20;

export function Card() {
  const touch = useTouchSource();
  const card = paint(({w, h}) => [
    // Fixed: built when the app is built.
    roundRect({w, h, radius: RADIUS, fill: '#4f7cff'}),
    // Reads the touch: built at run time, and only this one.
    circle({x: touch.x, y: touch.y, radius: 24, fill: '#fff'}),
  ]);
  return <View style={{width: 300, height: 180}} paint={card} />;
}
```

What keeps a part from being built ahead of time: a prop, a hook result (a touch source, a signal), a call
to a function that is not one of Loom's drawing functions or a pure helper in the same file, `Math.random`,
`Date`, a `let` variable, and a constant the file changes somewhere (such as an array it pushes to). That
part simply stays code and works as before, so nothing a drawing can do is lost. If the compiler cannot
build something, for example because a value is not valid, it leaves it alone and you see the error at run
time as usual.

The compiler needs to know the platform it builds for, which Metro provides. After upgrading Loom, restart
Metro with `--reset-cache`; a drawing built by another version of Loom is refused with a clear error. You
can turn this off with `['react-native-loom/babel', {paint: false}]`.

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
