---
outline: [2, 3]
---

# State

```ts
import {useLoomSignal, createStore, computed} from 'react-native-loom';
```

Signals and stores hold values outside React state. With the `react-native-loom/babel` plugin, a read is
tracked where it happens: `.value` in a `View` or `Text` prop or text binds that prop (the view updates,
nothing renders), `.value` in a component's body renders that component again when it changes, and
`.value` inside a computed value or an effect makes it a dependency. Guide: [Loom state](/guide/state/).

## Signals

### `signal`

Creates a writable signal. Create it at module scope for global state, or with `useLoomSignal` inside a
component.

<p class="api-meta"><code>signal&lt;T&gt;(initial: T, options?: SignalOptions): Signal&lt;T&gt;</code></p>

```ts
const count = signal(0, {name: 'count'});
count.value++;
```

### `computed`

A read-only value, recomputed when a signal it read changes.

<p class="api-meta"><code>computed&lt;T&gt;(fn: () =&gt; T, options?: &#123;name?: string&#125;): Computed&lt;T&gt;</code></p>

### `effect`

Runs `fn` now and again whenever a signal it read changes. `fn` may return a cleanup, which runs before
the next run and on dispose. Returns the dispose function.

<p class="api-meta"><code>effect(fn: () =&gt; void | (() =&gt; void)): () =&gt; void</code></p>

### `batch`

Writes inside `fn` notify once, when the outermost `batch` ends. Returns what `fn` returns.

<p class="api-meta"><code>batch&lt;T&gt;(fn: () =&gt; T): T</code></p>

### `untracked`

Runs `fn` without recording the signals it reads as dependencies.

<p class="api-meta"><code>untracked&lt;T&gt;(fn: () =&gt; T): T</code></p>

### `isSignal`

True for a signal or a computed value.

<p class="api-meta"><code>isSignal(value: unknown): value is ReadonlySignal&lt;unknown&gt;</code></p>

### `isSignalsUsed`

True once any signal was created.

<p class="api-meta"><code>isSignalsUsed(): boolean</code></p>

### `IS_SIGNAL`

The marker every signal carries: `signal[IS_SIGNAL] === true`.

<p class="api-meta"><code>unique symbol</code></p>

## Signal types

### `Signal<T>`

A writable signal: `value` reads and writes.

<p class="api-meta"><code>interface Signal&lt;T&gt; extends ReadonlySignal&lt;T&gt;</code></p>

### `ReadonlySignal<T>`

- `value: T`: reads the value and tracks the read.
- `peek(): T`: reads without tracking.
- `subscribe(listener: (value: T) => void): () => void`: calls `listener` on every later change and
  returns the unsubscribe function.
- `name?: string`: the name devtools show.

A signal is an object, never its value: `count.toFixed()` doesn't compile, and using a signal as a
primitive throws in development.

### `Computed<T>`

What `computed` and `useLoomComputed` return.

<p class="api-meta"><code>type Computed&lt;T&gt; = ReadonlySignal&lt;T&gt;</code></p>

### `SignalOptions`

- `name?: string`: the name devtools show. Without one, development builds use the call site.
- `native?: boolean`: lets a binding skip the JavaScript commit and write straight to the native view
  (paint, layout and text props). Needs the Loom renderer. See [Native updates](/guide/state/native).

## Hooks

There is no hook for reading a value: read `.value`, and the compiler decides what the read subscribes. See [Reading values](/guide/state/reading).

### `useLoomSignal`

A signal owned by this component, created on the first render and kept for its lifetime. Writing it
renders only what reads it.

<p class="api-meta"><code>useLoomSignal&lt;T&gt;(initial: T | (() =&gt; T), options?: SignalOptions &amp; &#123;scope?: &#x27;item&#x27; | &#x27;cell&#x27;&#125;): Signal&lt;T&gt;</code></p>

`scope` matters only in a LoomList row. `'item'` (the default) keeps the state with the item, so it
survives scrolling. `'cell'` keeps it with the recycled cell, so it starts over when the cell shows
another item.

```tsx
function Counter() {
  const count = useLoomSignal(0);
  return (
    <Pressable onPress={() => count.value++}>
      <Text>{count.value}</Text>
    </Pressable>
  );
}
```

### `useLoomComputed`

A computed value created once. `fn` always sees the latest closure, so it can read props.

<p class="api-meta"><code>useLoomComputed&lt;T&gt;(fn: () =&gt; T, options?: &#123;name?: string&#125;): Computed&lt;T&gt;</code></p>

### `useLoomEffect`

An effect with no dependency array: it runs after commit, and again whenever a signal it read changes.

<p class="api-meta"><code>useLoomEffect(fn: () =&gt; void | (() =&gt; void)): void</code></p>

### `useLoomLayoutEffect`

`useLoomEffect` before paint: after the commit's views are in place, before the frame is drawn.

<p class="api-meta"><code>useLoomLayoutEffect(fn: () =&gt; void | (() =&gt; void)): void</code></p>

### `useLoomMount`

Runs once after the first commit. The cleanup it returns runs on unmount.

<p class="api-meta"><code>useLoomMount(fn: () =&gt; void | (() =&gt; void)): void</code></p>

### `useLoomStore`

A store owned by this component, created on the first render and kept for its lifetime.

<p class="api-meta"><code>useLoomStore&lt;T extends object&gt;(initial: T | (() =&gt; T), options?: StoreOptions): T</code></p>

## Stores

Guide: [Stores](/guide/state/stores).

### `createStore`

A proxy over a plain object with every field reactive. Read and write it like any object. A read
subscribes to that one field, exactly where a `.value` read would. Nested plain objects and arrays are
reactive too, and every change is tracked: new keys, `delete`, index and `length` writes.

<p class="api-meta"><code>createStore&lt;T extends object&gt;(initial: T, options?: StoreOptions): T</code></p>

```ts
const app = createStore({user: {name: 'Ada'}, todos: [] as Todo[]});
app.user.name = 'Bo';
app.todos.push(todo);
```

### `snapshot`

A store part as an immutable copy, for code that compares by identity, such as a list's `data` or a
memoized row. Its identity changes when anything inside changes, and unchanged parts keep theirs. Any
other value is returned as it is. The plugin does this for you when a store part is passed to a component
imported from a package.

<p class="api-meta"><code>snapshot&lt;T&gt;(value: T): Snapshot&lt;T&gt;</code></p>

### `isStore`

True for a store, or a nested object or array of one.

<p class="api-meta"><code>isStore(value: unknown): boolean</code></p>

### `StoreOptions`

- `name?: string`: the name devtools show; fields are named by their path (`app.user.name`). The plugin adds it.

### `Snapshot<T>`

`T`, read-only at every depth. Functions stay as they are.

### `setKey`

Write `store[key] = value` instead; it is tracked.

<p class="api-meta">deprecated</p>

### `deleteKey`

Write `delete store[key]` (an object) or `splice` (an array) instead; it is tracked.

<p class="api-meta">deprecated</p>

## Components

### `loomComponent`

A component whose body runs once. Its props arrive as signals, so a new prop value is a signal write that
reaches the views through bindings, never a render. See
[Components with Loom state](/guide/state/components).

<p class="api-meta"><code>loomComponent&lt;P extends object&gt;(fn: (props: SignalProps&lt;P&gt;) =&gt; ReactElement | null): ComponentType&lt;P&gt;</code></p>

```tsx
const Price = loomComponent<{amount: number}>(({amount}) => (
  <Text>{amount.value.toFixed(2)}</Text>
));
```

### `SignalProps<P>`

One `ReadonlySignal` per prop: `{readonly [K in keyof P]-?: ReadonlySignal<P[K]>}`.
