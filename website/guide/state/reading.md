---
aside: false
---

# Reading values

You read a signal or a store field the way you read any variable. What a change costs later depends
only on where you read it. This page explains the four places a read can happen and how to choose.

<LoomDiagram name="readsites" />

## In a view: a binding

A read inside the props, the style or the text of a `View` or a `Text` becomes a **binding**. When
the value changes, Loom updates that view, and nothing renders.

```tsx
<Text style={{color: theme.value.text}}>{count.value * 2} items</Text>
<View style={{opacity: fade.value, width: progress.value * 300}} />
```

The expression can be anything: arithmetic, a template string, a condition, a store field. The
plugin wraps it in a small computed value that the view follows. If the expression turns out not to
read any Loom state (for example `option.value` on a plain object), it is passed exactly as written.

Only `View` and `Text` from React Native (and `LoomShell`) bind this way, because their props reach a
native view unchanged. `TextInput` and `Switch` are the exception for `value`: they take the signal
itself, and a write reaches the native control without a render. A read passed to any other component
is a read in the component's body, described next.

## In the component body: a tracked render

A read anywhere else in the component (in an `if`, a variable, a prop of another component, a
`.map()` over a list) is part of the render itself. The plugin makes the component **track** it:
when the value changes, the component renders again, exactly as with `useState`.

```tsx
function Inbox() {
  if (session.value == null) {
    return <SignIn />;
  }
  return <MessageList messages={inbox.messages} />;
}
```

`Inbox` renders again when `session` changes, or when `inbox.messages` is replaced. Each render
records its reads afresh, so a branch that isn't taken any more stops causing renders.

This is still cheaper than React state in one important way: only the component that read the value
renders. A parent that owns the state but doesn't read it in its body never renders.

## In a computed value or an effect: a dependency

Inside `useLoomComputed`, `computed`, `useLoomEffect` or `effect`, a read is a **dependency**: the
computed value recomputes, or the effect runs again, when the value changes.
[Derived values and effects](/guide/state/derived) covers both.

## In a handler: just a value

Event handlers, timers and callbacks run later, outside any render. A read there returns the current
value and subscribes nothing.

```tsx
<Pressable onPress={() => submit(form.email, form.password)} />
```

## Choosing where to read

Read where the value is needed, and let the cost follow:

- To show a value, read it in the view. It is free: no render, ever.
- To decide the structure, read it in the body. That component renders when it changes, and only
  that component.
- If a body read changes far more often than the structure does, read a computed value instead. For
  example, read `isEmpty` instead of `items.length`, so the component renders when the list
  becomes empty, not on every add.

## Reading without the plugin

Without the plugin, a read in a component's body returns the value once and never updates.
Development builds catch this and show a LogBox error once per place, naming the component and the
value ([When a read is missed](/guide/state/compiler#when-a-read-is-missed)).
