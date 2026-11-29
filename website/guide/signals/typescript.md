---
aside: false
---

# TypeScript

Loom state is fully typed and needs no TypeScript setup. This page covers the types you'll use most and
how they catch mistakes.

## Reading values

Read `.value` wherever you use a signal, in views as everywhere else. To TypeScript, `fade.value` is a
plain number, so React Native's own prop types accept it:

```tsx
<View style={{opacity: fade.value}} pointerEvents={pointer.value} />
<Text>{count.value} items</Text>
```

The Babel plugin turns these reads into bindings ([The compiler](/guide/signals/compiler)), so the
types and the runtime both see what you wrote.

## The types

```ts
import type {Signal, ReadonlySignal, Computed, Snapshot} from 'react-native-loom';

const count: Signal<number> = signal(0);           // read and write .value
const doubled: Computed<number> = computed(() => count.value * 2);
function Badge(props: {count: ReadonlySignal<number>}) {/* reads props.count.value */}
```

A computed value is a `ReadonlySignal`, so a prop typed `ReadonlySignal<number>` accepts either. Type a
prop as a signal when the child should read it, so the parent doesn't render
([Passing values to children](/guide/signals/components#passing-values-to-children)).

Stores keep the type of the object you give them, so `createStore({items: [] as Item[]})` is used as a
plain `{items: Item[]}`. A snapshot of it is `Snapshot<Item[]>`: the same shape, read-only at every
depth.

## Mistakes it catches

A signal is never typed as its value, so a forgotten `.value` is a type error:

```tsx
count.toFixed();                       // error: a Signal has no toFixed
<View style={{opacity: fade}} />       // error: a view takes the value, read fade.value
```

Writing to a computed value or a read-only signal is an error too, and so is a value of the wrong type
(`opacity: name.value` where `name` holds a string).

An import of a type from `react-native-loom` (`import type {Signal} from 'react-native-loom'`) is enough
for the plugin to compile the file, which matters for a component whose only Loom state arrives through
its props.
