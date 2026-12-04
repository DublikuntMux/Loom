---
outline: [2, 3]
---

# Native values

```tsx
import {useScrollSource} from 'react-native-loom';

const scroll = useScrollSource();
<ScrollView scrollSource={scroll}>{content}</ScrollView>
<View style={{opacity: scroll.y.interpolate([0, 200], [1, 0])}} />
```

A native value is computed by the UI thread each frame from a source (a scroll offset, a finger, the
keyboard), with no JavaScript. Put it straight in a style. Guide:
[Scroll, pan and keyboard values](/guide/motion/native-values).

## Sources

### `useScrollSource`

A scroll view's content offset as `x` and `y`. Give it to a ScrollView as `scrollSource`; FlashList,
LegendList and FlatList pass the prop on to theirs.

<p class="api-meta"><code>useScrollSource(): LoomScrollSource</code></p>

### `usePanSource`

A finger's translation on a view as `x` and `y`, and `active` (1 while the finger is down). Give it to the
View as `panSource`.

<p class="api-meta"><code>usePanSource(options?: LoomPanSourceOptions): LoomPanSource</code></p>

`release` sets what `x` and `y` do when the finger lifts. `'snap'` (the default) returns them to 0 at
once. `'spring'`, or a spring config `{stiffness?, damping?, mass?, snapX?, snapY?}`, springs natively
from the finger's velocity to 0, or to the snap point it was heading for.

### `createScrollSource`

`useScrollSource` outside a component, for a source shared across screens.

<p class="api-meta"><code>createScrollSource(): LoomScrollSource</code></p>

### `createPanSource`

`usePanSource` outside a component.

<p class="api-meta"><code>createPanSource(options?: LoomPanSourceOptions): LoomPanSource</code></p>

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

## Props

### `scrollSource`

Makes this scroll view produce the source's `x` and `y`, natively every frame.

<p class="api-meta"><code>LoomScrollSource</code> · ScrollView</p>

### `panSource`

Makes this view produce the source's pan translation, natively every frame.

<p class="api-meta"><code>LoomPanSource</code> · View</p>

## LoomNativeValue

Where a native value can go: `opacity`, border radii, `shadowOpacity`, `shadowRadius`, `elevation`, a
transform operation (`translateX`, `translateY`, `scale`, `scaleX`, `scaleY`, `rotate` in degrees), and,
interpolated to colors, `backgroundColor`, `borderColor` and its sides, `shadowColor` and `tintColor`.
Each operation returns a new native value, so they chain.

### `interpolate`

Maps through the ranges; inputs ascend. Output colors mix per channel and give a color for a color key.
`extrapolate` is `'clamp'` by default, holding the end values; `'extend'` continues the line.

<p class="api-meta"><code>interpolate(input: number[], output: number[] | string[], options?: &#123;extrapolate?: &#x27;clamp&#x27; | &#x27;extend&#x27;&#125;): LoomNativeValue</code></p>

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
