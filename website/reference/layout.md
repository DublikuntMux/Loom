---
outline: [2, 3]
---

# Layout and text

Styles and functions for sizing. Style keys and props need the
[`react-native-loom/props` types](/reference/build-tools#props-types) to type-check.

## Styles by available space

Guide: [Styles by available space](/guide/layout/available-space).

### `when`

Applies styles by the parent's laid-out content size, in the same frame as the layout. Each entry's
`style` applies while every bound it gives holds; later entries win over earlier ones.

<p class="api-meta"><code>ReadonlyArray&lt;LoomWhen&lt;S&gt;&gt;</code> · View, Text and Image styles</p>

```tsx
<View style={{flexDirection: 'column', when: [{minWidth: 600, style: {flexDirection: 'row'}}]}} />
```

An entry takes `minWidth`, `maxWidth`, `minHeight` and `maxHeight` in points, `colorScheme`
(`'light'` or `'dark'`, the system appearance), `reduceMotion` (the system setting) and `style`.

### `useLayout`

A signal of a view's layout, `{x, y, width, height}`, and the handler to pass as its `onLayout`. Binding
the signal, or a computed value of it, to a prop or text updates only that, with no render.

<p class="api-meta"><code>useLayout(): [Signal&lt;LoomLayout&gt;, (event: LayoutChangeEvent) =&gt; void]</code></p>

```tsx
const [layout, onLayout] = useLayout();
<View onLayout={onLayout}>
  <Text>{layout.value.width}</Text>
</View>
```

## Text

### `measureText`

The size a `<Text style={style}>` holding `text` gets, from the same platform text layout a mounted
`Text` uses. Synchronous. Throws a `TypeError` naming the problem for invalid arguments, or without the
Loom renderer. Guide: [Measuring text](/guide/layout/measure-text).

<p class="api-meta"><code>measureText(text: string, style?: StyleProp&lt;TextStyle&gt;, options?: MeasureTextOptions): TextMeasurement</code></p>

Options: `width`, the width the text wraps at (omit it for one unwrapped line), and `numberOfLines`
(0 or omitted means no limit). The result is `{width, height, truncated}`; `truncated` is true when
`numberOfLines` cut the text short.

```ts
const {height} = measureText(message, styles.body, {width: 280});
```

### `textCase`

Typed and pasted text changes to this case natively, before it shows.

<p class="api-meta"><code>&#x27;upper&#x27; | &#x27;lower&#x27;</code> · TextInput · iOS</p>

### `allowedCharacters`

Typed and pasted characters outside this set are dropped natively, before they show. See [Filtering what's typed](/guide/state/patterns#filtering-what-s-typed).

<p class="api-meta"><code>&#x27;digits&#x27; | &#x27;letters&#x27; | &#x27;alphanumeric&#x27;</code> · TextInput · iOS</p>
