---
outline: [2, 3]
---

# Native values

```tsx
import {useScrollSource} from 'react-native-loom';

const scroll = useScrollSource();
<>
  <ScrollView onScroll={scroll}>{content}</ScrollView>
  <View style={{opacity: scroll.y.interpolate([0, 200], [1, 0])}} />
</>
```

A native value is computed by the UI thread each frame from a source (a scroll offset, a finger, the
keyboard), with no JavaScript. Put it straight in a style. Guide:
[Scroll, gesture, pointer and keyboard values](/guide/motion/native-values).

## Sources

### `useScrollSource`

A scroll view's content offset as `x` and `y`. Give it to a ScrollView, FlashList, LegendList or
FlatList as `onScroll`.

<p class="api-meta"><code>useScrollSource(): LoomScrollSource</code></p>

### `usePanSource`

A drag on a view: `x` and `y` (the translation of the fingers' centroid), `vx` and `vy` (velocity in
points per second), `active` (1 while a finger is down) and `fingers` (how many are down). Give it to
the View as `onTouchStart`.

<p class="api-meta"><code>usePanSource(options?: LoomPanSourceOptions): LoomPanSource</code></p>

`release` sets what `x` and `y` do when the fingers lift. `'snap'` (the default) returns them to 0
at once. `'stay'` keeps them, and the next drag continues from there. `'spring'`, or a spring config
`{stiffness?, damping?, mass?, snapX?, snapY?}`, springs natively from the release velocity to 0, or
to the snap point it was heading for.

### `useGestureSource`

A view's pinch `scale` (1 at rest), two-finger `rotation` in degrees, `focalX`/`focalY` between the
fingers, `pressed` (1 while a finger is down) and `fingers`. Give it to the View as `onTouchStart`.
They return to rest on release, or with `release: 'stay'` the scale and rotation stay and the next
pinch continues from them.

<p class="api-meta"><code>useGestureSource(options?: &#123;release?: &#x27;snap&#x27; | &#x27;stay&#x27;&#125;): LoomGestureSource</code></p>

### `usePointerSource`

A pointer (mouse, trackpad, stylus hover) over a view: `x` and `y` in its coordinates, kept after it
leaves, and `inside` (1 while over it). Give it to the View as `onPointerMove`.

<p class="api-meta"><code>usePointerSource(): LoomPointerSource</code></p>

### `createScrollSource`

`useScrollSource` outside a component, for a source shared across screens.

<p class="api-meta"><code>createScrollSource(): LoomScrollSource</code></p>

### `createPanSource`

`usePanSource` outside a component.

<p class="api-meta"><code>createPanSource(options?: LoomPanSourceOptions): LoomPanSource</code></p>

### `createGestureSource`

`useGestureSource` outside a component.

<p class="api-meta"><code>createGestureSource(options?: &#123;release?: &#x27;snap&#x27; | &#x27;stay&#x27;&#125;): LoomGestureSource</code></p>

### `createPointerSource`

`usePointerSource` outside a component.

<p class="api-meta"><code>createPointerSource(): LoomPointerSource</code></p>

### `createSource`

A source your code or a native library publishes numbers to, found by `name` (`vendor.library.thing`). Every
channel is a native value: `source.speed`. The same name is the same source everywhere, and a native library
publishes it with `loom::Source::create(runtime, name, channels)`. Pass the channel names, or how many channels; a name
that exists with another count throws. A
channel can't be called `name`, `id`, `channels`, `set`, `read`, `settle` or `halt`.

<p class="api-meta"><code>createSource(name: string, channels: readonly string[] | number): LoomCustomSource</code></p>

```tsx
const meter = createSource('app.meter', ['level', 'peak']);
meter.set({level: 0.4, peak: 0.9});
<View style={{opacity: meter.level}} />
```

`set(channel, value)` publishes a number, or `set({channel: value, ...})` several. `read(channel)` gives the
current value. `settle(channel, {to, velocity, stiffness, damping, mass, snap})` moves the channel by itself, as a
spring in the native frame loop, to `to` or to the nearest of `snap`; a new `set` or `halt(channel)` stops it.

```tsx
meter.settle('level', {velocity: 2, snap: [0, 0.5, 1]});
```

### `defineSourceKind`

A kind of per-view source for a native library, like a scroll view's offset or a view's pan. `channels` are its native
values and a source of the kind goes in the view's `prop`. The library's native side (`loom::SourceKind::define`) hears
which view produces it and publishes into it. `create()` makes a source, `use()` makes one for the component's
lifetime. The same name and shape return the same kind.

<p class="api-meta"><code>defineSourceKind(name: string, options: {channels: readonly string[]; prop: string}): LoomSourceKind</code></p>

```tsx
const progress = defineSourceKind('acme.video', {channels: ['time', 'duration'], prop: 'progressSource'});

function Player() {
  const source = progress.use();
  return <VideoView progressSource={source} style={{width: source.time.divide(source.duration).multiply(300)}} />;
}
```

Names starting with `loom.` are Loom's own.

### `useSource`

`createSource` for the component's lifetime.

<p class="api-meta"><code>useSource(name: string, channels: readonly string[] | number): LoomCustomSource</code></p>

### `isNativeValue`

Whether a value is a native value. Always false without the Loom renderer, so a library can fall back to its own
way of animating.

<p class="api-meta"><code>isNativeValue(value: unknown): value is LoomNativeValue</code></p>

### `toSpec`

A native value's expression as plain data, versioned as `{v: 1, e: expression}`, for a native library that reads,
observes or binds it itself (in C++, `loom::Expression::compile(runtime, spec)`). Throws for anything that is not a native
value.

<p class="api-meta"><code>toSpec(value: LoomNativeValue): LoomSpec</code></p>

### `asProp`

A native value for a library prop typed as `number` (or `string` for a color). It returns the same value and
only changes its type for TypeScript; the renderer finds the native value in the prop whatever the library
says the type is. Throws for anything that is not a native value.

<p class="api-meta"><code>asProp&lt;T = number&gt;(value: LoomNativeValue): T</code></p>

### `keyboard`

The keyboard, followed every frame, interactive dismiss included. `height` is in points; `progress` goes
from 0 (hidden) to 1 (shown).

<p class="api-meta"><code>&#123;readonly height: LoomNativeValue; readonly progress: LoomNativeValue&#125;</code></p>

```tsx
<View style={{transform: [{translateY: keyboard.height.multiply(-1)}]}} />
```

### `useEnv`

An `env()` value as a read-only native value, starting at the current value. `name` is
`'safe-area-inset-top'`, `'safe-area-inset-right'`, `'safe-area-inset-bottom'`,
`'safe-area-inset-left'` or `'keyboard-inset-height'`. See
[Viewport units, calc() and env()](/guide/layout/units-and-env#useenv).

<p class="api-meta"><code>useEnv(name): LoomNativeValue</code></p>

## Handlers

A source is a function: it goes in the event prop that drives it (`onScroll`, `onTouchStart`,
`onPointerMove`), and
Loom attaches it natively when the view mounts.

### `with`

One handler for this source and other sources or your own functions. The sources are still attached
at mount.

<p class="api-meta"><code>with(...others: Array&lt;LoomSourceHandler | ((event) =&gt; void)&gt;): LoomSourceHandler</code></p>

```tsx
<View onTouchStart={pan.with(gesture)} />
<ScrollView onScroll={scroll.with(e => track(e.nativeEvent.contentOffset.y))} />
```

## LoomNativeValue

Where a native value can go: paint (`opacity`, border radii, `shadowOpacity`, `shadowRadius`,
`elevation`, a transform operation, and, as a color, `backgroundColor`, `borderColor` and its sides,
`shadowColor` and `tintColor`), written in the same frame; layout lengths; and any other prop a host
view takes, applied with a native commit. Each operation returns a new native value, so they chain.

### `interpolate`

Maps through the ranges; inputs ascend. Output colors mix per channel and give a color for a color key.
`extrapolate` is `'clamp'` by default, holding the end values; `'extend'` continues the line.

`easing` curves each segment: `'linear'`, `'ease'`, `'easeIn'`, `'easeOut'`, `'easeInOut'` or a cubic
bezier `[x1, y1, x2, y2]`.

<p class="api-meta"><code>interpolate(input: number[], output: number[] | string[], options?: &#123;extrapolate?: &#x27;clamp&#x27; | &#x27;extend&#x27;; easing?: LoomNativeEasing&#125;): LoomNativeValue</code></p>

```ts
scroll.y.interpolate([0, 200], ['#ffffff', '#1d9bf0']);
```

### `add`

The sum.

<p class="api-meta"><code>add(other: number | LoomNativeValue): LoomNativeValue</code></p>

### `subtract`

The difference.

<p class="api-meta"><code>subtract(other: number | LoomNativeValue): LoomNativeValue</code></p>

### `multiply`

The product.

<p class="api-meta"><code>multiply(other: number | LoomNativeValue): LoomNativeValue</code></p>

### `divide`

The quotient.

<p class="api-meta"><code>divide(other: number | LoomNativeValue): LoomNativeValue</code></p>

### `min`

The smaller of the two.

<p class="api-meta"><code>min(other: number | LoomNativeValue): LoomNativeValue</code></p>

### `max`

The larger of the two.

<p class="api-meta"><code>max(other: number | LoomNativeValue): LoomNativeValue</code></p>

### `clamp`

Held between `low` and `high`.

<p class="api-meta"><code>clamp(low: number | LoomNativeValue, high: number | LoomNativeValue): LoomNativeValue</code></p>

### `isAbove`

A condition: 1 while the value is above `limit`, else 0 (`true`/`false` in `get` and listeners).

<p class="api-meta"><code>isAbove(limit: number | LoomNativeValue): LoomNativeValue</code></p>

### `isBelow`

A condition: 1 while the value is below `limit`.

<p class="api-meta"><code>isBelow(limit: number | LoomNativeValue): LoomNativeValue</code></p>

### `isBetween`

A condition: 1 while the value is between `low` and `high`, both included, in either order.

<p class="api-meta"><code>isBetween(low: number | LoomNativeValue, high: number | LoomNativeValue): LoomNativeValue</code></p>

### `and`

1 while both conditions hold.

<p class="api-meta"><code>and(other: number | LoomNativeValue): LoomNativeValue</code></p>

### `or`

1 while either condition holds.

<p class="api-meta"><code>or(other: number | LoomNativeValue): LoomNativeValue</code></p>

### `not`

1 while the condition does not hold.

<p class="api-meta"><code>not(): LoomNativeValue</code></p>

### `select`

`whenTrue` while the condition holds (the value is not 0), else `whenFalse`: two numbers or values, or
two colors.

<p class="api-meta"><code>select(whenTrue: number | LoomNativeValue | string, whenFalse: number | LoomNativeValue | string): LoomNativeValue</code></p>

### `timing`

Moves to each new value over `duration` ms (default 250) along `easing` (default `'easeInOut'`), on the
UI thread.

<p class="api-meta"><code>timing(options?: &#123;duration?: number; easing?: LoomNativeEasing&#125;): LoomNativeValue</code></p>

### `spring`

Springs to each new value from where it is, keeping its speed, on the UI thread. Defaults: stiffness 170,
damping 26, mass 1.

<p class="api-meta"><code>spring(options?: &#123;stiffness?: number; damping?: number; mass?: number&#125;): LoomNativeValue</code></p>

### `get`

The current value, read from native now: a number, `true`/`false` for a condition, a CSS color for a
color. `timing` and `spring` read their target.

<p class="api-meta"><code>get(): number | boolean | string</code></p>

### `addListener`

Calls `listener` when the value changes, at most once per JavaScript task with the latest value; on a
condition, only when it flips.

<p class="api-meta"><code>addListener(listener: (value: number | boolean | string) =&gt; void): &#123;remove(): void&#125;</code></p>
