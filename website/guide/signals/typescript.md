---
aside: false
---

# TypeScript

Loom state is fully typed. This page covers the one setting you need so that signals type-check in
view props and styles, and the types you'll use most.

## The setting

Add `jsxImportSource` to `tsconfig.json`:

```json
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "react-native-loom"
  }
}
```

It only changes types: React Native's Babel setup keeps compiling JSX as before. With it, every prop
and style value of a `View`, a `Text` or a `LoomShell` also accepts a signal of the right type, so
these type-check:

```tsx
<View style={{opacity: fade}} pointerEvents={pointer} />
<Text>{count}</Text>
```

Most code reads `.value` anyway (`opacity: fade.value`), which type-checks with or without the
setting. You need it when you pass the signal itself, for example a prop that holds a signal handed
on to a view.

Type errors still catch real mistakes. A string signal where a number goes is an error, and so is a
signal passed to your own component when its prop expects a plain value: that component would
receive the signal object.

## The types

```ts
import type {Signal, ReadonlySignal, Computed, Snapshot} from 'react-native-loom';

const count: Signal<number> = signal(0);           // read and write .value
const doubled: Computed<number> = computed(() => count.value * 2);
function Badge(props: {count: ReadonlySignal<number>}) {/* ... */}
```

A computed value is a `ReadonlySignal`, so a prop typed `ReadonlySignal<number>` accepts either.

Stores keep the type of the object you give them, so `createStore({items: [] as Item[]})` is used as
a plain `{items: Item[]}`. A snapshot of it is `Snapshot<Item[]>`: the same shape, read-only at every
depth.

A signal is never typed as its value: `count.toFixed()` doesn't compile, so a missing `.value` shows
up as a type error.
