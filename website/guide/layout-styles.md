---
aside: false
---

# Styles by available space

`when` applies styles by the size of the view's parent. Loom checks it right after layout and lays
out again in the same frame, so the first frame is already right: no `onLayout` round trip, no
flash of the wrong layout.

```tsx
<View
  style={{
    flexDirection: 'row',
    when: [
      {maxWidth: 400, style: {flexDirection: 'column'}},
      {minWidth: 800, style: {padding: 32}},
    ],
  }}
/>
```

::: tip TypeScript
Loom's additions to React Native's types are opt-in. Add them in `tsconfig.json`:
`"compilerOptions": {"types": ["react-native-loom/props"]}` (keep the other entries you list there).
Without it, React Native's types stay as they are.
:::

- An entry applies while the parent's content size (inside its padding and border) is within every
  bound it gives: `minWidth`, `maxWidth`, `minHeight`, `maxHeight`, in points.
- Several entries can apply; a later one wins over an earlier one for the same key.
- `style` takes any style the view takes, layout and paint alike, including `StyleSheet` styles.
- When no entry sets a key any more, the view goes back to its own value for it.
- Combine it with [`transition`](/guide/transition-style) to animate the change.
- Mistakes (a bound that isn't a number, an entry without a style, an unknown key inside `style`)
  log an error in development naming the component and the file and line. Loom ignores the invalid
  entry.

## `useLayout`

`useLayout()` returns the view's layout as a signal, and the handler to pass as its `onLayout`.

```tsx
const [layout, onLayout] = useLayout();

<View onLayout={onLayout}>
  <Text>{useLoomComputed(() => `${Math.round(layout.value.width)} pt wide`)}</Text>
</View>
```

Binding the signal, or a computed value of it, updates only what shows it. The component doesn't
render again. It's zeros until the first layout.

`when` needs the Loom JS renderer. It works on iOS today; Android is coming. `useLayout` works
everywhere.
