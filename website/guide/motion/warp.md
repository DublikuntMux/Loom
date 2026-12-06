---
aside: false
---

# Warping views

`warp` bends a view like jelly: ripples, waves, a pinch, a swirl, or a page curl. Everything inside
the view bends with it (text, images, buttons, drawings), but it all stays real and touchable. Only the
pixels move.

```tsx
import {Image, Text, View} from 'react-native';
import {useTouchSource, warp} from 'react-native-loom';

export function Cover({cover}: {cover: number}) {
  const touch = useTouchSource();
  return (
    <View warp={warp.pinch({center: [touch.x, touch.y], radius: 80, strength: 0.8})}>
      <Image source={cover} style={{width: 300, height: 200}} />
      <Text>Pull to refresh</Text>
    </View>
  );
}
```

Touch the card and it bulges under your finger. You pick an effect (`warp.pinch` here), give it numbers,
and put it in the `warp` prop.

Every number in an effect can be a [moving number](/guide/motion/paint-interaction), like `touch.x` above
or `clock`, so an effect can follow your finger, the clock or a scroll with no JavaScript per frame.
Lengths are in points.

::: tip TypeScript
`warp` is part of Loom's opt-in types: `loom setup` makes `tsconfig.json` extend
`./node_modules/.loom/tsconfig.json` ([Prop types](/reference/build-tools#prop-types)).
:::

## The effects

### `warp.ripple`

Rings that travel outward, like a drop in water.

```tsx
<View warp={warp.ripple({amplitude: 6, wavelength: 40})}>{children}</View>
```

- `center`: where the rings start, `[x, y]`. The middle of the view by default.
- `amplitude`: how strong the rings push, in points.
- `wavelength`: the distance between rings, in points.
- `phase`: moves the rings, in radians. It follows `clock` by default, so they travel on their own.
- `radius`: rings fade out with distance. 0 means no fade.

### `warp.wave`

A wave that rolls across the view, like a flag.

```tsx
<View warp={warp.wave({amplitude: 8, wavelength: 80, angle: 0})}>{children}</View>
```

- `amplitude`, `wavelength`, `phase`: as for ripple.
- `angle`: the direction the wave travels, in degrees. 0 travels to the right.

### `warp.pinch`

Magnifies or squeezes the view around a point, like a lens.

- `center`: `[x, y]`.
- `radius`: how far the effect reaches.
- `strength`: above 0 (up to 1) magnifies, below 0 squeezes.

### `warp.swirl`

Twists the view around a point, like stirring.

- `center`: `[x, y]`.
- `radius`: where the twist fades out.
- `angle`: how many degrees it twists at the center.

### `warp.shift`

Splits the red and blue colors apart, like a glitch or a cheap lens.

- `dx`, `dy`: how far apart, in points.

### `warp.pixelate`

Turns the view into big square pixels.

- `size`: how wide each square is, in points.

### `warp.curl`

Peels the view back like a sticker, a protective film or a page. The film rolls around the fold, you see
the back of it, and a shadow falls on the film and on what lies underneath. Wherever the view has peeled
away, what is under it shows, so put the curled view on top of the content it covers.

This one is a button covered by a film. Drag left and the film peels off the right edge. Let go and it
snaps open or shut.

```tsx
import {Button, View} from 'react-native';
import {linear, paint, roundRect, usePanSource, warp} from 'react-native-loom';

const W = 240;
const H = 84;

const film = paint(() => [
  roundRect({w: W, h: H, radius: H / 2, fill: 'rgba(226,235,255,0.2)'}),
  roundRect({w: W, h: H, radius: H / 2, fill: linear([0, 0], [W, H], ['rgba(255,255,255,0.6)', 'rgba(255,255,255,0.05)'])}),
]);

export function SaveButton() {
  const pan = usePanSource({release: {snapX: [-W, 0]}});
  return (
    <View style={{width: W, height: H}}>
      <Button title="Save" />
      <View
        onTouchStart={pan}
        paint={film}
        warp={warp.curl({fold: pan.x.add(W).clamp(0, W)})}
        style={{position: 'absolute', width: W, height: H}}
      />
    </View>
  );
}
```

The drag moves the fold natively, with no JavaScript per frame.

#### `fold`

How far from the held edge the fold is, in points. When it equals the view's width the view is flat, and
as it shrinks the view peels back. At 0 the whole view is rolled up and lies turned over beside the held
edge, so it is still visible there. To make a fully peeled view disappear, also fade its `opacity`. The
default is 0, so always set it.

#### `radius`

How tight the roll is, in points. 18 by default. A bigger radius gives a wider, softer roll.

#### `angle`

Which way it peels, in degrees. 0 holds the left edge and peels from the right (the default). 90 holds the
top and peels from the bottom, 180 holds the right edge, and 270 holds the bottom. Angles in between peel
from a corner.

#### `light` and `shadow`

How strong the shine on the film and the shadow it casts are, from 0 to 1. Both are 1 by default.

#### Where `curl` works

`warp.curl` works on `View`, `Text`, `ScrollView` and `TextInput`, and bends the view's children and its
drawing with it. Unlike the other effects it also works on every Android version.

The turned-over part can reach past the view's box, up to the view's length past the held edge. A parent
with `overflow: 'hidden'` cuts it.

Touches land where the view is laid out, not on the bent pixels, so a press on the turned-over flap
reaches whatever lies under it in the layout.

## Combine with paint

A view with both `paint` and `warp` bends its drawing along with its children: the drawing stays between
the background and the children, and the whole picture is warped.

## 3D

`warp.curl` is the 3D one here. For tilting and flipping cards, see [3D effects](/guide/motion/paint-3d).

## Save work: `fps`

Every effect takes `fps`, for example `warp.wave({fps: 30})`: the most frames a second it redraws while it
animates. A warp that is off screen, hidden, or scrolled out of its list draws nothing.

## Where it works

- **Android:** Android 13 and later, except `warp.curl`, which works on every version. Older versions draw
  the view without the effect.
- **iOS:** the view is drawn to a picture and a shader bends it.

## Cost

A view without `warp` pays nothing. A warped view costs work in proportion to its size: a card is cheap
and a full screen is not. Keep warped views small and few. On iOS a change inside the view also redraws
it once, and only when something changed. On Android a curl that holds still is kept as a picture, so a
list of curled views scrolls like a list of flat ones; while the fold moves, animate a few at a time.

## What it does not do

- Touches land where the view is laid out, not where the warp moves its pixels.
- The warp stays inside the view's own box (a drawing's bleed is cut, and displaced content that leaves the
  box is cut off). `warp.curl` is the exception: its turned-over part may reach past the box.
- The seven effects are built in. Custom shaders are not part of Loom.
