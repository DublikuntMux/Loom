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

## Running once on mount

`useLoomMount` runs a function once after the first commit and its cleanup on unmount. It is
`useEffect` with an empty dependency array, without the lint warnings:

```tsx
useLoomMount(() => {
  const subscription = socket.on('message', m => inbox.messages.push(m));
  return () => subscription.remove();
});
```

## Batching

Each write notifies right away. To change several values and notify once, wrap the writes in `batch`:

```tsx
batch(() => {
  form.email = '';
  form.password = '';
  status.value = 'idle';
});
```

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
