---
aside: false
---

# 3D effects

Loom has a few simple 3D effects: tilt a card toward your finger, flip it over, spin it, or peel it back
like a sticker. It is not a 3D engine. There are no models, cameras or lighting. For those, use a graphics
library such as Skia or WebGPU.

## Tilt a card under your finger

Put a `rotateX` and `rotateY` in the view's `transform`, and drive them with a drag. Everything runs
natively, with no JavaScript per frame.

```tsx
import {View} from 'react-native';
import {paint, roundRect, usePanSource} from 'react-native-loom';

const card = paint(({w, h}) => [roundRect({w, h, radius: 16, fill: '#ff7a59'})]);

export function TiltCard() {
  const pan = usePanSource({release: 'spring'});
  return (
    <View
      onTouchStart={pan}
      paint={card}
      style={{
        width: 240,
        height: 140,
        transform: [
          {perspective: 600},
          {rotateY: pan.x.interpolate([-200, 200], [-60, 60])},
          {rotateX: pan.y.interpolate([-200, 200], [40, -40])},
        ],
      }}
    />
  );
}
```

How it reads:

- `usePanSource` follows a drag. `release: 'spring'` makes the card spring back flat when you let go.
- `interpolate([-200, 200], [-60, 60])` turns a drag of up to 200 points into a tilt of up to 60 degrees.
- `rotateY` turns the card around its vertical axis, like opening a door. `rotateX` tips it forward and
  back.
- **`perspective` makes it look 3D.** The side that turns away gets smaller. A smaller number is a
  stronger effect: 500 to 1000 looks natural. It has to be the first item in `transform`.

This is a normal view transform, so it works on any view, with or without `paint`.

## Tilt with scrolling

Any [native source](/guide/motion/native-values) can drive the tilt. This header tips back as you scroll:

```tsx
import {ScrollView, View} from 'react-native';
import {useScrollSource} from 'react-native-loom';

export function Screen() {
  const scroll = useScrollSource();
  return (
    <ScrollView onScroll={scroll}>
      <View
        style={{
          height: 160,
          backgroundColor: '#4f7cff',
          transform: [{perspective: 800}, {rotateX: scroll.y.interpolate([0, 300], [0, 45])}],
        }}
      />
      <View style={{height: 1200}} />
    </ScrollView>
  );
}
```

## Flip or spin shapes inside a drawing

A `group` inside `paint` can tilt too. `rotateY` and `rotateX` are in degrees:

- 0 is flat,
- 90 is edge-on (you see a thin line),
- 180 is turned over.

```tsx
import {View} from 'react-native';
import {clock, group, paint, roundRect, text} from 'react-native-loom';

const W = 200;
const H = 120;

const flipping = paint(() => [
  group({rotateY: clock.mul(70), origin: [W / 2, H / 2]}, [
    roundRect({w: W, h: H, radius: 16, fill: '#ff3d77'}),
    text({text: 'Flip', x: W / 2, y: H / 2 + 9, size: 28, weight: 700, align: 'center', fill: '#fff'}),
  ]),
]);

export const Flip = () => <View style={{width: W, height: H}} paint={flipping} />;
```

`clock.mul(70)` is a number that grows by 70 every second, so the card keeps turning. `origin` is the point
it turns around, here the middle of the card. To flip once, animate `rotateY` from 0 to 180 instead.

A tilt inside a drawing is seen straight on, without perspective: shapes squash and shear, and a
rectangle stays a parallelogram. It is great for flips and spins. When you want the far side to look
smaller, tilt the view with `perspective`, as in the first example.

## Peel a view back

[`warp.curl`](/guide/motion/warp#warp-curl) peels any view back like a sticker or a page, with the back of
the film showing and a shadow underneath.

## What you can and cannot do

- Tilt and flip views and groups, with or without perspective.
- Drive them from a drag, a scroll, the clock or the phone's tilt.
- Peel with `warp.curl`.
- No 3D models, depth buffer, cameras or lighting.
