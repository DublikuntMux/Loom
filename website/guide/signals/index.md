---
aside: false
---

# Loom state

Loom state is a way to hold values that change often (a count, a progress value, the text in a
field, a user's profile) so that a change reaches exactly the views that show it, without React
rendering the components around them. You keep React, hooks and components; Loom state is for the
values, not the structure. Read this section if your screens update often, if a small change
re-renders more than it should, or if you want global state without a state library.

```tsx
import {Pressable, Text} from 'react-native';
import {useLoomSignal} from 'react-native-loom';

function Counter() {
  const count = useLoomSignal(0);
  return (
    <Pressable onPress={() => count.value++}>
      <Text>Pressed {count.value} times</Text>
    </Pressable>
  );
}
```

`Counter` renders once. Each press changes `count`, and Loom updates that one text view. Nothing
else runs.

::: tip Think of a spreadsheet
Type a new number into cell A1, and only the cells whose formulas use A1 change. Nobody reprints the
sheet. A signal is that cell. Each `Text` or `View` that reads it is a formula, so a change reaches
exactly those views and nothing else.

React state works more like reprinting the page. The component that owns the state runs again,
React compares what it printed with last time, and then fixes the differences.
:::

## Why

With React state, a change renders the component that owns the state, then every child that isn't
memoized. React compares the new elements with the old ones, and the commit writes what differs.
That is the right amount of work when the structure of the screen changes. It is far too much when
only a number in one text view changed, and that is most updates: counters, timers, progress, form
input, selection, likes.

<LoomDiagram name="signalvsstate" />

With Loom state, a change follows the reads. Loom knows which views showed the value, so it updates
those views and nothing else: no component renders and React compares nothing. When a component's
own logic depends on the value (which screen to show, whether a branch exists), that component, and
only that one, renders again, just as it would with React state.

On a low-end Android phone, writing one value 150 times took 645 ms of JavaScript time with React
state and 263 ms with Loom state for a single text view. Next to 50 sibling views, it was 1430 ms
against 319 ms. [Benchmarks](/benchmarks#loom-state-signals-against-react-state) has the full table,
the device and the command that reproduces it.

## The pieces

- A **signal** holds one value. Make one inside a component with `useLoomSignal`, or anywhere with
  `signal`. Read and write it through `.value`.
- A **computed value** is derived from other values and kept up to date
  ([Derived values and effects](/guide/signals/derived)).
- An **effect** runs code when the values it read change.
- A **store** is a plain object or array whose every field is reactive, for state with structure
  ([Stores](/guide/signals/stores)).

You read values the way you read any variable. Where the read happens decides what updates; that is
the one idea to learn ([Reading values](/guide/signals/reading)). The Babel plugin makes it work
([The compiler](/guide/signals/compiler)).

<LoomDiagram name="readsites" />

## Requirements

- **The Loom JS renderer** (`jsRenderer: "loom"`), which updates views from Loom state
  ([Turning it on](/guide/js-renderer/setup)).
- **The Babel plugin** `react-native-loom/babel`, which turns reads into bindings and subscriptions
  ([The compiler](/guide/signals/compiler)).

On React Native's own renderer the API still imports and works as plain JavaScript: a component that
reads a value renders again when it changes, like React state. You get the same behavior but none
of the savings.

## The section

| Page | Read it to |
|---|---|
| [Your first signal](/guide/signals/first-signal) | Make one, show it, change it |
| [Reading values](/guide/signals/reading) | Know what a read costs, by where it happens |
| [Derived values and effects](/guide/signals/derived) | Compute from other values, run side effects |
| [Stores](/guide/signals/stores) | Hold objects and lists, and global state |
| [Components with Loom state](/guide/signals/components) | Components whose body runs once |
| [Patterns](/guide/signals/patterns) | Lists, forms, animation, shared and per-screen state |
| [Native updates](/guide/signals/native) | Updates that skip JavaScript entirely |
| [The compiler](/guide/signals/compiler) | Set up the plugin and see what it rewrites |
| [Debugging](/guide/signals/debugging) | DevTools: values, bindings, re-renders, rewrites |
| [TypeScript](/guide/signals/typescript) | Type signals in props and styles |
| [Migrating a screen](/guide/signals/migrating) | Move a screen from useState, step by step |
