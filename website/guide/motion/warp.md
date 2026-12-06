---
aside: false
---

# Warp

`warp` distorts a view and everything inside it, per pixel, on the GPU: text, images, buttons and
paint are bent as one picture. The children stay real, live, touchable views; only their pixels move.

```tsx
import {warp, useTouchSource} from 'react-native-loom';

const touch = useTouchSource();

<View warp={warp.pinch({center: [touch.x, touch.y], radius: 80, strength: 0.8})}>
  <Image source={cover} />
  <Text>Pull to refresh</Text>
</View>
```

Every number takes a native value, so an effect follows the clock, a touch or a scroll with no
JavaScript per frame, as in [paint](/guide/motion/paint). Lengths are in points.

::: tip TypeScript
The `warp` prop is part of Loom's opt-in types: `loom setup` makes `tsconfig.json` extend
`./node_modules/.loom/tsconfig.json` ([Prop types](/reference/build-tools#prop-types)).
:::

## `warp.ripple`

Rings that travel out from `center` (the middle of the view by default). `amplitude` and
`wavelength` are in points, `phase` is in radians and moves the rings (it follows `clock` by
default), and `radius` fades the rings out with distance (0 means no fade).

## `warp.wave`

A sine wave across the view that displaces sideways to the direction it travels. `amplitude`,
`wavelength`, `phase` and `angle` (degrees, 0 travels to the right).

## `warp.pinch`

Magnifies (`strength` above 0, up to 1) or squeezes (below 0) the view around `center`, inside
`radius`.

## `warp.swirl`

Twists the view around `center`: `angle` degrees at the center, fading to none at `radius`.

## `warp.shift`

Splits the red and blue channels apart by `dx` and `dy` points, as a glitch or a lens does.

## `warp.pixelate`

Coarse square pixels, `size` points wide.

## `warp.curl`

Peels the view back over a cylinder, like a sticker, a protective film or a page. The film rolls
round the fold and the turned-over part shows its back, lit from the upper left. A shadow falls on
the film and on what lies beneath. Where the view has left, what is beneath it shows, so put the
curled view on top of the content it covers.

```tsx
import {linear, paint, roundRect, usePanSource, warp} from 'react-native-loom';

const W = 240;
const H = 84;

const film = paint(() => [
  roundRect({w: W, h: H, radius: H / 2, fill: 'rgba(226,235,255,0.2)'}),
  roundRect({w: W, h: H, radius: H / 2, fill: linear([0, 0], [W, H], ['rgba(255,255,255,0.6)', 'rgba(255,255,255,0.05)'])}),
]);

function SaveButton() {
  // Dragging left peels the film from the right edge; letting go snaps it open or shut.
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

Everything runs on the UI thread: the drag moves the fold with no JavaScript per frame.

### `fold`

How far from the held edge the fold is, in points, measured along the direction of the peel. The
view is flat when `fold` is its full length in that direction (its width for the default angle). At 0
the whole view is rolled up and lies turned over beside the held edge, so it is still visible there: to
make a peeled view disappear, also fade it with `opacity`. The default is 0, so set it.

### `radius`

The radius of the roll, in points. 18 by default. A larger radius makes a wider, softer roll.

### `angle`

Degrees, 0 by default: the direction from the held edge to the free edge. 0 holds the left edge and
peels from the right, 90 holds the top and peels from the bottom, 180 holds the right edge and 270
holds the bottom. Other angles peel from a corner.

### `light` and `shadow`

How strong the lighting and the shadow are, from 0 to 1. Both are 1 by default.

### Where it works

`warp.curl` works on `View`, `Text`, `ScrollView` and `TextInput`, and bends the view's children and
its paint with it. On Android it works on every version, unlike the other effects. On iOS it is a
shader like the others.

On Android the view is drawn once into a bitmap and bent as a mesh. The bitmap is at most about
1.6 million pixels (about 6 MB), drawn at a lower resolution for a bigger view, and is drawn again
only when the view's content changes: moving the fold costs a few hundred vertices. A curl that holds still is kept
as a texture (Android 10 and later), so a list of curled views scrolls like a list of flat ones. While the fold
moves, each curl costs several draws, so animate a few at a time. A paint that moves inside a curled view draws the bitmap again every frame. The bitmap is released when the
curl is removed or the view goes away.

The turned-over part can reach past the view's box, up to the length of the view past the held
edge. An ancestor with `overflow: 'hidden'` clips it.

### Touch and bleed

Touches land where the view is laid out, not on the bent pixels: a press on the turned-over flap
reaches whatever is under it in the layout. A paint's bleed is not drawn in a curl, which bends the
view's own box.

## Frames per second

Every effect takes `fps`, for example `warp.wave({fps: 30})`: the most frames a second it redraws
while it animates. A warp that is off screen, hidden, or scrolled out of its list draws nothing.

## Paint and warp together

A view with both `paint` and `warp` bends its paint with its children: the paint stays between the
background and the children, and the whole picture is warped.

## Where it runs

- **Android:** Android 13 (API 33) and later, through a runtime shader on the view, except `warp.curl`, which works on every version. It reads the view
  live, so anything that changes inside the view shows in the warp at once. Older versions draw the
  view without the effect.
- **iOS:** the view is drawn to a texture and a shader reads it. The texture is redrawn only when
  the view's content changes (a child, its layout, its text, its paint, an animation inside it), so a
  warp that animates over still content costs one shader pass per frame and an idle warp costs
  nothing. The texture is drawn at up to 2 pixels per point. Views with their own `paint` inside a
  warped view are drawn into the warp too, laid over the other children, at the place the view
  is laid out (a transform on such a view is not applied).

## Cost

Nothing is paid by a view without `warp`. A warped view costs a shader pass over its own area, so
the cost follows the pixels warped: a card is cheap and a full screen is not. On iOS a change inside the view also redraws it to a texture on the CPU, and only when something changed. Keep warped views small and few. For effects beyond these seven, or for a whole screen, use a graphics
library such as Skia or WebGPU.

## What it does not do

- Touches land where the view is laid out, not where the warp moves its pixels.
- The warp does not draw outside the view's own box: a paint's bleed is clipped, and displaced
  content that leaves the box is cut off. `warp.curl` is the exception: its turned-over part may
  reach past the box.
- Effects are the built-in seven. A custom shader is not part of Loom.
