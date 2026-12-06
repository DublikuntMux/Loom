---
outline: [2, 3]
---

# Motion

The style keys and functions that animate natively. Style keys need the
[`react-native-loom/props` types](/reference/build-tools#prop-types) to type-check.

## transition style

Guide: [Animating style changes](/guide/motion/style-transitions).

### `transition`

Changes to `opacity`, `backgroundColor`, `borderRadius`, `borderColor`, `transform`, a Text's `color` and
the view's layout frame animate natively from the value on screen to the new one, `height: 'auto'`
included. A number is the duration in milliseconds. An array gives properties different timings: each
property takes the first entry that names it. `0` applies changes at once; inside a state style it times
entering that state.

<p class="api-meta"><code>number | LoomTransitionTiming | ReadonlyArray&lt;LoomTransitionTiming&gt;</code> · View and Image styles</p>

```tsx
<View style={{height: open ? 'auto' : 0, overflow: 'hidden', transition: 300}} />
```

### `duration`

Milliseconds.

<p class="api-meta"><code>number</code> · default <code>250</code></p>

### `delay`

Milliseconds before it starts.

<p class="api-meta"><code>number</code> · default <code>0</code></p>

### `easing`

A CSS easing name or a cubic-bezier.

<p class="api-meta"><code>&#x27;linear&#x27; | &#x27;ease&#x27; | &#x27;ease-in&#x27; | &#x27;ease-out&#x27; | &#x27;ease-in-out&#x27; | [x1, y1, x2, y2]</code> · default <code>&#x27;ease&#x27;</code></p>

### `properties`

What animates. `'layout'` is the frame: position and size.

<p class="api-meta"><code>Array&lt;&#x27;all&#x27; | &#x27;layout&#x27; | &#x27;opacity&#x27; | &#x27;backgroundColor&#x27; | &#x27;borderRadius&#x27; | &#x27;borderColor&#x27; | &#x27;transform&#x27; | &#x27;color&#x27;&gt;</code> · default all</p>

## State styles

Keys a style object may hold, applied natively while the view is in that state, with no React render.
`transition` animates them. A state's style may set any key the view takes (a Text's `color`, an Image's
`tintColor`). Guide: [Interaction states](/guide/motion/interaction-states).

```tsx
<Pressable style={{backgroundColor: '#eee', ':pressed': {backgroundColor: '#ddd'}, transition: 120}} />
```

### `':pressed'`

Touch down on the view or a child, released like `Pressable`.

### `':focused'`

The input has focus.

<p class="api-meta">TextInput</p>

### `':focusWithin'`

A descendant has focus.

### `':hovered'`

A pointer is over the view.

### `':disabled'`

`accessibilityState.disabled` or `aria-disabled`; on a TextInput, also `editable={false}`.

### `':selected'`

`accessibilityState.selected` or `aria-selected`.

### `':checked'`

`accessibilityState.checked` or `aria-checked`.

### `':placeholderShown'`

The input is empty.

<p class="api-meta">TextInput</p>

### `':stuck'`

A `position: 'sticky'` view while it is pinned.

## View transitions

Guide: [View transitions](/guide/motion/view-transitions).

### `<ViewTransition>`

React's `ViewTransition` animates natively in the commit's frame: enter, exit, update and shared
elements (`name`). Its `enter`, `exit`, `update` and `share` props take a class name.

<p class="api-meta">from <code>react</code></p>

### `registerViewTransitionClass`

Gives a class its timing. Unregistered classes use 250 ms `'ease'`, and `'none'` turns the animation
off. The name is one word other than `'none'` and `'auto'`. Throws a `TypeError` for an invalid name or
timing.

<p class="api-meta"><code>registerViewTransitionClass(name: string, timing: &#123;duration?, delay?, easing?&#125;): void</code></p>

```tsx
registerViewTransitionClass('slow', {duration: 600, easing: 'ease-in-out'});

<ViewTransition update="slow">
  <Card />
</ViewTransition>
```

`duration` and `delay` are milliseconds (defaults 250 and 0); `easing` takes the same values as in
`transition`.

## Paint and warp

The `paint` and `warp` props, and the helpers that build them, are documented with their guides, one
heading for each shape, option and effect.

### `paint`

Draws shapes, gradients, text and images behind and in front of a view's children, on `View`, `Text`,
`ScrollView` and `TextInput`. Guide: [Drawing with paint](/guide/motion/paint).

### `warp`

Distorts a view and its children on the GPU: `warp.ripple`, `warp.wave`, `warp.pinch` and the other
effects, and `warp.curl`, which peels the view back. Guide: [Warping views](/guide/motion/warp).

## Types

- **`LoomTransition`**: `number | LoomTransitionTiming | ReadonlyArray<LoomTransitionTiming>`.
- **`LoomTransitionTiming`**: `{duration?, delay?, easing?, properties?}`.
- **`LoomStateStyles`**: the state keys, each an optional `LoomStateStyle`.
- **`LoomStateStyle`**: a Text or Image style.
