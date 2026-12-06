---
aside: false
---

# Touch, time and motion

Shapes that follow a finger, press, keep time or react to the device, with no JavaScript per frame.

## Pressing shapes

Any shape or group takes `onPress`, `onPressIn` and `onPressOut`. Each gets `{x, y}`, the point in the view in points.

```tsx
paint(() => [
  circle({x: 70, y: 70, radius: 40, fill: '#f5a623', onPress: () => open()}),
  group({translate: [150, 200], onPress: () => select('card')}, [
    roundRect({x: -80, y: -30, w: 160, h: 60, radius: 12, fill: '#4a90e2'}),
    circle({radius: 18, fill: '#fff', onPress: () => select('dot')}),
  ]),
]);
```

The topmost shape under the finger that has a handler, or sits in a group that has one, is pressed.
Its own handler runs first, then its groups', innermost first. A shape with no handler and no
handling group lets the press through to the shapes under it. Shapes in front of the children
(`above`) are tested before shapes behind them.

`onPressIn` runs when the finger goes down on the shape. `onPress` runs when it lifts on the shape it
went down on. `onPressOut` runs when it lifts anywhere, or the touch is cancelled.

A filled shape is pressed anywhere inside it, including its stroke. A line, or a shape with no fill,
is pressed within its stroke width, and at least 6 points. Groups apply their `translate`, `scale`
and `rotate`, and `clip` limits where a press lands. Paint hits are found natively from the program as
drawn now, so shapes that move by a native value are pressed where they are on screen.

The press is observed like the touch values: the view's children and its own touch handlers work
as without it. A view that uses it observes touches only while a handler exists.

## Touch and time

### `useTouchSource()`

Returns the touch on the view that holds the paint: `x`, `y`, `down` (1 while a finger is down),
`vx` and `vy` (points per second), and two lists. Paint only observes touches: the view's children
and handlers behave as without it.

### `createTouchSource()`

`useTouchSource` outside a component.

### `touch.taps` and `touch.trail`

`each(list, build)` draws the body once per entry. `taps` has one entry per touch-down, the last 8.
`trail` holds the recent positions while touching, the last 48. Entries are newest first and leave
the list after their `life`, one second unless you call `.life(ms)`. `.max(n)` limits how many are
drawn. In the body, `entry.x`, `entry.y`, `entry.age` (seconds), `entry.index` and `entry.count`
are native values.

### `clock`

Seconds since the view first drew. A paint that reads it redraws every frame, and stops when it no
longer reads anything that moves.

### `noise(x, y?)`

Smooth noise from -1 to 1 of one number or two, computed on the UI thread. `noise(clock.mul(0.8))`
drifts without repeating in a way the eye picks up, which is what a wobble, a flicker or a floating
particle wants. Add a second number to walk through a 2D field.

### `useMotionSource()`

The device's motion as native values, with no JavaScript per sample. The sensors run while the
component is mounted and stop after the last one unmounts.

- `gravity.x`, `gravity.y`, `gravity.z`: the direction of gravity in g, in the device's axes. Upright
  in portrait is `y = -1`, face up is `z = -1`. Tilting the phone right gives a positive `x`.
- `rotation.x`, `rotation.y`, `rotation.z`: the rotation rate in rad/s.
- `shake`: 0 at rest, above 1 for a hard shake, falling back within a second.

```tsx
const motion = useMotionSource();
const level = paint(({w, h}) => [
  circle({x: w.div(2).add(motion.gravity.x.mul(w.div(2.4))), y: h.div(2), radius: 14, fill: '#ef476f'}),
]);
```

The values are the device's axes, not the screen's, so they do not turn with the screen's
orientation. A device without the sensor reads 0.

## With Reanimated and Gesture Handler

A view with `paint` is an ordinary view, so it can be an `Animated.View`: Reanimated transforms, opacity and
size animations move and resize the paint with the view, and the paint always draws at the size the
view has on screen.

Wrap it in a `GestureDetector` as usual. The paint keeps reading `useTouchSource()` while a pan, a
scroll or any other gesture runs, and the touch ends when the finger lifts.

A Reanimated shared value is not a native value of the paint, so it cannot go inside the draw list.
Copy it into a Loom signal with `useAnimatedReaction` and `scheduleOnRN` (one JavaScript hop per
change), or drive the paint with `clock`, `timing`, `spring` and the touch values, which need none.
