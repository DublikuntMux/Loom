---
aside: false
---

# Interaction states

Put a state key in a view's style and Loom applies that style while the view is in the state. The
swap happens natively, without a React render, and `transition` animates it.

```tsx
<View
  style={{
    backgroundColor: '#3F72AF',
    transition: 150,
    ':pressed': {backgroundColor: '#F9A826', transform: [{scale: 0.97}]},
    ':disabled': {opacity: 0.4},
  }}
/>
```

| Key | Applies while |
| --- | --- |
| `':pressed'` | A finger is down on the view or on a child of it. Released like `Pressable`: on lift, when a scroll view takes the gesture, or 20 points outside the view. |
| `':focused'` | The view has focus (a `TextInput`). |
| `':focusWithin'` | A view inside it has focus. |
| `':hovered'` | A pointer is over it (iPad pointer, Mac). |
| `':disabled'` | `accessibilityState.disabled` or `aria-disabled` is true, or a TextInput has `editable={false}`. |
| `':selected'` | `accessibilityState.selected` or `aria-selected` is true. |
| `':checked'` | `accessibilityState.checked` or `aria-checked` is true. |
| `':placeholderShown'` | A TextInput is empty. |
| `':stuck'` | A [`position: 'sticky'`](/guide/motion/native-values#sticky-views) view is pinned. |

`when` (see [Styles by available space](/guide/layout/available-space)) also takes the device's conditions:

```tsx
when: [
  {colorScheme: 'dark', style: {backgroundColor: '#111'}},
  {reduceMotion: true, style: {transition: 0}},
]
```

## Animation

- With `transition` on the view, entering and leaving a state animate with that timing. A change
  mid-animation continues from the value on screen.
- A `transition` inside a state times entering that state; leaving uses the view's own:
  `':pressed': {opacity: 0.6, transition: 0}` darkens at once and fades back.
- An array times properties separately:
  `transition: [{properties: ['backgroundColor'], duration: 120}, {properties: ['transform'], duration: 250}]`.
- `borderColor` animates too (with `opacity`, `backgroundColor`, `borderRadius`, `transform` and the frame).
- While the system's reduce motion setting is on, every transition is instant. `Loom.transitions = false`
  (or the native [`transitions`](/reference/configuration) setting) does the same for the whole app.

States work on any view, also inside FlashList, LegendList and FlatList rows. Later state keys win
over earlier ones in the order of the table; a state wins over `when`. A mistake in a state value
logs an error in development naming the component and line.

It needs the Loom JS renderer, on iOS and Android.
