---
aside: false
---

# Native updates

By default a bound write goes through a small JavaScript commit: no component renders, but
JavaScript still builds the change for native to apply. A native signal skips that commit: the write
goes straight to native, which patches the views itself. Read this page for values that change every
frame.

::: tip Think of a dimmer switch
A normal binding is like asking the front desk to dim the lights in your room: quick, but it goes
through the desk (a small JavaScript commit) every time. A native signal wires a dimmer into the
wall. You turn it, and the light changes. For a value that changes every frame, that difference adds
up.
:::

## Turn it on

```tsx
const fade = useLoomSignal(1, {native: true});
```

`native: true` hands the signal's value to Loom's native signal table, which patches every view the
signal is bound to:

- paint props (opacity and colors, for example) directly on the view;
- layout props through one native commit;
- a text child through its text node.

Many bindings of one native signal cost one native call per write. The component's own tree keeps
the value it was created with, so React's diff does not fight the signal.

## What cannot update natively

A value native cannot represent (a function, a host object, a platform color) takes the ordinary
JavaScript binding instead. The result is the same on screen; it goes through a commit. The
development panel marks each binding as `js` or `native` with the reason
([Debugging](/guide/signals/debugging)).

Only reads in a `View` or `Text` are bindings, native or not. A read passed to another component is
part of that component's render ([Reading values](/guide/signals/reading)).

`native` needs the Loom JS renderer and is ignored elsewhere.
