---
aside: false
---

# Debugging

Loom state is visible in development builds: every signal, store field and computed value, what each
one reads and what reads it, which views it is bound to, which components it re-rendered, and every
rewrite the compiler made. This page shows where to find each of these.

## Where to look

There are two ways to see the same data:
- **The Loom panel** in React Native DevTools, next to the React tabs. It appears when the app's
  dev dependencies include `@rozenite/metro` and its Metro config goes through Loom's integration
  (`withLoom`), which serves the panel.
- **`<LoomDevOverlay />`**, an in-app panel for setups without DevTools. Render it once near the root;
  it renders nothing in production.

```tsx
import {LoomDevOverlay} from 'react-native-loom';

export default function App() {
  return (
    <>
      <Navigation />
      <LoomDevOverlay />
    </>
  );
}
```

Both have the same tabs.

## Signals

Every signal, computed value and store field, with its current value and the place it was created.
Names come from your code: `const count = useLoomSignal(0)` is called `count`, a store field is named
by its path (`app.cart.items[0].qty`), and a computed value the compiler made from a JSX expression is
named by that expression (`count.value * 2`). Select one to see:
- what it reads and what reads it, as a small graph;
- every view it is bound to, with the prop and whether the binding runs in JavaScript or natively
  (with the reason when it can't run natively). Hover or tap a binding to highlight the view on the
  device.

The write log below shows recent writes with old and new values. Turn on **verbose** to record the
stack of each write, to find out what changed a value.

Stores are listed with their whole current value.

## Renders

Which components rendered again because of Loom state, how many times, and which write caused each
render (`Inbox <- session`). A component listed here is reading a value in its body. If it renders
more than you expect, read a computed value instead
([Reading values](/guide/state/reading#choosing-where-to-read)).

```text
Re-rendered by a signal read in the body (component <- written signal)
  14x  Inbox (src/Inbox.tsx:8)  <- session
   3x  CartBadge (src/Cart.tsx:40)  <- cart.items
```

Read it as: "`Inbox` rendered 14 times, each time because `session` was written". If `Inbox` only
needs to know whether someone is signed in, read a computed `signedIn` instead, and it renders twice.

The tab also lists the components that track reads, the
[`loomComponent`](/guide/state/components) bodies that ran more than once, and the fold summary.

## Compiler

Everything the plugin rewrote, file by file: the line, the code, and what it became. A line is one of:
- **bound**: a read became the signal itself;
- **bound as a computed**: an expression became a binding;
- **tracked**: a component or hook whose render reads Loom state, with the read that decided it (or
  "may read", for a component whose callers the plugin can't see);
- **not tracked**: a component in a compiled file whose render reads no Loom state;
- **passed as an immutable snapshot**: store data passed to a library component;
- **left to a re-render**, with the reason: a read the plugin couldn't bind. These are worth a look on
  a hot screen.

A file in the tab reads roughly like this:

```text
src/Cart.tsx
  12  <Text>{total.value.toFixed(2)}</Text>     bound as a computed (no render)
  15  <Text>{count}</Text>                       bound (no render)
  20  function CartBadge                         tracked: re-renders on the Loom state its render reads
  31  <FlatList data={cart.items} />             passed as an immutable snapshot
```

LoomList row types that fall back to rendering in JavaScript (values mode) are listed at the top with
their reason ([Rows and state](/guide/lists/rows)).

## Warnings

Development builds report each of these once per place. The first two are LogBox errors:
- a component that reads Loom state during its render with nothing tracking it, with the reason
  ([When a read is missed](/guide/state/compiler#when-a-read-is-missed));
- a store passed to a native view's prop, which the view would never see change;
- a signal used as a primitive (`count + 1` instead of `count.value + 1`), which throws;
- a binding marked `native` that has to run in JavaScript, with the reason;
- an effect that writes in a loop that never settles (more than 100 passes), naming the signals the
  effects wrote.

## React DevTools

Loom hooks show their current value and how many bindings, components, computed values and effects read them in the React DevTools
component inspector, next to React's own hooks.
