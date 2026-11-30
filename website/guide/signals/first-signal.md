---
aside: false
---

# Your first signal

This page builds a small screen with one signal: a value you show, change from a button, and use in
a condition. Read it first if you haven't used signals before.

## Make one

Inside a component, `useLoomSignal` makes a signal that belongs to that component. It is created on
the first render and kept for the component's lifetime, like `useState`.

```tsx
import {Pressable, Text, View} from 'react-native';
import {useLoomSignal} from 'react-native-loom';

export function Likes() {
  const likes = useLoomSignal(0);

  return (
    <View>
      <Text>{likes.value} likes</Text>
      <Pressable onPress={() => likes.value++}>
        <Text>Like</Text>
      </Pressable>
    </View>
  );
}
```

The value lives in `likes.value`. You read it like a variable and change it with an assignment.
There is no setter function and no dependency array.

## What happens on a press

The press sets `likes.value`. The `Text` that shows it is bound to it, so Loom updates that text
view. `Likes` does not render again, React compares nothing, and the button doesn't change.

You didn't do anything to make the text a binding. The Babel plugin saw a read of `likes.value`
inside a `Text` and compiled it into one ([Reading values](/guide/signals/reading) has the rules).

## Use it in a condition

Now show a badge once the count passes ten:

```tsx
export function Likes() {
  const likes = useLoomSignal(0);

  return (
    <View>
      <Text>{likes.value} likes</Text>
      {likes.value > 10 ? <Text>Popular</Text> : null}
      <Pressable onPress={() => likes.value++}>
        <Text>Like</Text>
      </Pressable>
    </View>
  );
}
```

The second read decides which elements exist, so a binding can't express it. The plugin makes the
component track the values its body reads instead, and `Likes` renders again whenever `likes`
changes, just as it would with `useState`. The first text is still a binding.

To render only when the badge actually appears or disappears, not on every like, derive the
condition and read that:

```tsx
const popular = useLoomComputed(() => likes.value > 10);
// ...
{popular.value ? <Text>Popular</Text> : null}
```

`popular` changes twice in the whole count, so `Likes` renders twice.
[Derived values and effects](/guide/signals/derived) covers computed values.

## Signals outside components

A signal doesn't have to belong to a component. `signal` makes one anywhere, and a signal at module
scope is global state:

```tsx
import {signal} from 'react-native-loom';

export const unread = signal(0);
```

Any component can show `unread.value`, and any code (a push notification handler, a network
callback) can change it. [Stores](/guide/signals/stores) covers state with more structure.

## Peek

`.value` read inside a computed value or an effect makes it a dependency. When you want the current
value without that, use `peek()`:

```tsx
useLoomEffect(() => {
  analytics.track('likes', {count: likes.value, unread: unread.peek()});
});
```

This effect re-runs when `likes` changes, but not when `unread` does.

## Next

- [Reading values](/guide/signals/reading): what each kind of read costs.
- [Stores](/guide/signals/stores): objects, lists and global state.
