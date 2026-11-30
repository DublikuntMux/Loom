---
aside: false
---

# Derived values and effects

A computed value is a value worked out from other values and kept up to date. An effect is code that
runs when the values it reads change. This page covers both, plus batching, `untracked` and the
mount hook.

## Computed values

```tsx
const items = useLoomSignal<Item[]>([]);
const total = useLoomComputed(() => items.value.reduce((sum, i) => sum + i.price, 0));
const isEmpty = useLoomComputed(() => items.value.length === 0);
```

A computed value reads like a signal (`total.value`) but can't be written. It recomputes only when a
value it read changes, and only when something reads it. Reading it twice costs one computation.

Use one to:
- **name a calculation** used in more than one place;
- **cut renders**: a body that reads `isEmpty.value` renders when the list becomes empty or
  non-empty, not on every change to the list;
- **combine sources**: signals, store fields and other computed values in one expression.

Outside components, `computed` does the same:

```tsx
export const cartTotal = computed(() => cart.items.reduce((s, i) => s + i.price * i.qty, 0));
```

If a computed value throws, a view bound to it keeps its last value and the error is reported once,
with the computed value's name. It recovers on the next successful computation.

## Effects

```tsx
useLoomEffect(() => {
  storage.set('draft', draft.value);
});
```

`useLoomEffect` runs after the component first commits, then again whenever a value it read changes.
It has no dependency array: what it reads is what it depends on. Return a function to clean up before
the next run and on unmount:

```tsx
useLoomEffect(() => {
  const id = setInterval(() => (seconds.value += 1), 1000);
  return () => clearInterval(id);
});
```

Outside components, `effect` runs the function now and returns a function that stops it.

Effects are for side effects: saving, logging, talking to native modules. To show a value, read it in
the view instead; that needs no effect.

`useLoomLayoutEffect` is the same, but it runs before the frame is drawn, as `useLayoutEffect` does.
Use it to measure a view, or to set a value that must be right in the first frame the user sees.

## Running once on mount

`useLoomMount` runs a function once after the first commit and its cleanup on unmount. It is
`useEffect` with an empty dependency array, without the lint warnings:

```tsx
useLoomMount(() => {
  const subscription = socket.on('message', m => inbox.messages.push(m));
  return () => subscription.remove();
});
```

## Listeners and callbacks

A React component that adds a listener in `useEffect` has a familiar problem. The listener sees the
values of the render it was created in, so it must be re-created whenever one changes. That is what
the dependency array and `useCallback` are for, and each change costs a render and a re-subscribe.

A signal is an object, not a value captured by the closure, so a listener that reads `.value` when it
runs always sees the current value. It's the difference between a photo of a clock and a window that
looks at the clock: React's listener holds a photo from its render, and a signal is the window. Add
the listener once:

```tsx
function KeyboardSpacer() {
  const enabled = useLoomSignal(true);
  const height = useLoomSignal(0);

  useLoomMount(() => {
    const show = Keyboard.addListener('keyboardDidShow', e => {
      if (enabled.value) height.value = e.endCoordinates.height;
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => (height.value = 0));
    return () => {
      show.remove();
      hide.remove();
    };
  });

  return <View style={{height: height.value}} />;
}
```

The listener is added on mount and removed on unmount. Turning `enabled` off later changes what the
next event does without touching the subscription, and `KeyboardSpacer` never renders, because the
height is a binding.

Choose by what the subscription depends on:
- **Nothing:** use `useLoomMount`. Values the listener reads at event time come from signals.
- **A value:** use `useLoomEffect`, and read the value in the effect's body, not in the listener. For
  example, subscribing to `room.value`'s channel re-subscribes when the room changes, and cleans up
  the old subscription first.

`useCallback` is rarely needed. Its job is to keep a function's identity stable so that memoized
children and dependency arrays don't see a change. With Loom state, components render far less often,
and a handler that reads signals is correct whichever render created it.

Plain props are still ordinary JavaScript values. A listener added on mount keeps the props of the
first render, as in React. When a long-lived listener needs a value from its parent, pass a signal
instead of the value.

## Batching

Each write notifies right away. To change several values and notify once, wrap the writes in `batch`:

```tsx
batch(() => {
  form.email = '';
  form.password = '';
  status.value = 'idle';
});
```

Without `batch`, a view that shows both the email and the status could update twice, once per
write. With it, everything settles first and each view updates once: like sending one message with
three changes instead of three messages.

Views update, effects run and components render once, at the end of the outermost batch. A store's
array methods (`push`, `splice`, `sort` and the rest) batch their own writes.

## Reading without depending

Inside a computed value or an effect, `peek()` reads one signal without depending on it, and
`untracked(fn)` does the same for everything `fn` reads:

```tsx
useLoomEffect(() => {
  log(query.value, untracked(() => settings.locale));
});
```
