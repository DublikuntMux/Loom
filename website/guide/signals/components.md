---
aside: false
---

# Components with Loom state

Most components need nothing special: read Loom state where you need it, and only what read it
updates. This page covers the cases where you want more control: passing values to children,
components whose body should run only once, and how this interacts with folding.

## Passing values to children

Pass the signal or the store object, not the value it holds, when the child should follow changes on
its own:

```tsx
function Player() {
  const progress = useLoomSignal(0);
  return <ProgressBar progress={progress} />;
}

function ProgressBar({progress}: {progress: ReadonlySignal<number>}) {
  return <View style={{width: progress.value * 300, height: 4}} />;
}
```

The parent renders once. Each change updates the bar's width and nothing renders. If you passed
`progress.value` instead, the parent would read it in its body and render on every change, which
works but costs more.

The same goes for stores: pass `app.user`, and let the child read `user.name`. Shown in a `Text`, the
name updates with no render at all; read in the child's body, it renders the child; the parent never
renders for it. A signal read as `.value` in a view is a binding wherever it
came from, so passing a signal is the cheapest way to hand a frequently changing value down.

## Several signals in one hook

`useLoomState` makes a signal per key in a single hook, which is cheaper than one `useLoomSignal` call per value
when a component holds many:

```tsx
const state = useLoomState({name: 'Ada', count: 0});

<Text>{state.name.value}</Text>;
state.count.value += 1;
```

The signals are created once and kept for the component's lifetime. They do not belong to a list item, so inside a
`LoomList` row keep using `useLoomSignal`.

## Components whose body runs once

`loomComponent` makes a component whose body runs only once. Every prop arrives as a signal, so when
the parent passes a new value, the signal changes and the views that read it update, but the body
doesn't run again and React doesn't look inside the component.

```tsx
const Row = loomComponent<{title: string; done: boolean}>(function Row(props$) {
  return (
    <View style={{opacity: props$.done.value ? 0.5 : 1}}>
      <Text>{props$.title.value}</Text>
    </View>
  );
});

// used as an ordinary component:
<Row title={todo.title} done={todo.done} />
```

::: tip Think of a puppet
A normal component is redrawn from scratch every time its parent hands it new props. A
`loomComponent` is a puppet built once: new props pull the strings (the signals) and only the parts
attached to those strings move.
:::

Use it for rows and widgets that a parent re-renders often with props that change in value but not in
structure. The body runs again only for its own reasons: React state inside it, a context it reads
changing, or a value its body reads (not one its views read) changing. Development builds report
when that happens, since it is usually unintended.

A prop that is later left out becomes `undefined`. A prop that first appears on a later render gets
its signal then. A callback or object prop is a signal too: call it through `props$.onPress.peek()`
in a handler.

## Folding

Independently of Loom state, the plugin compiles a tree of `View` and `Text` elements into one
element that React reconciles as a unit ([Folding](/guide/js-renderer/folding)). A binding inside a
folded tree is a slot in it, updated directly. A component can use React state, Loom state or both,
and its views still fold.
