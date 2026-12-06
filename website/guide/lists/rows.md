---
aside: false
---

# Rows and state

A row is your own component. This page explains what the Babel plugin can bind natively, how to keep
state per item that survives scrolling, how taps work in a recycled row, and how to find out why a row
type fell back to values mode.

## What binds natively

The plugin follows how the item (and its neighbors and index) reaches the row's views. Everything in
this list binds natively:

- **Fields at any depth:** `item.title`, `item.author.name`, `item.stats.likes`.
- **Text built from fields:** `{item.likes} likes`, a template string, `item.name.toUpperCase()` and
  the other common string and number methods.
- **Choices:** `item.verified ? 'blue' : 'gray'`, `item.price ?? 0`, comparisons and arithmetic.
- **Visibility:** `{item.image && <Image ... />}` and `cond ? <A /> : <B />`. Both branches exist in
  the cell, and native shows the right one.
- **Props passed down** to your own child components, which are compiled the same way, and small
  helper functions with a single expression, which the plugin inlines.
- **Loom state** read in the row's views: per-item signals (next section), and anything the plugin
  rewrote into a binding, such as `{liked.value ? '♥' : '♡'}`.

Event handlers, effects and callbacks can do anything: they run in JavaScript, with the right item
(see [Taps](#taps-and-other-events)).

## What doesn't

A row type falls back to values mode, rendering in JavaScript for each item, when its output depends
on the item in a way the plugin can't express. The most common causes:
- a call the plugin can't see into, over item data: `formatDate(item.createdAt)` where `formatDate`
  isn't a one-expression helper in your code;
- the item, or a field of it, passed to a hook: `useMemo(() => ..., [item])`, or a custom hook;
- item data passed to a component it doesn't compile: a class component, or a library component with
  no adapter;
- a `useLoomComputed` in the row that isn't a choice, a visibility or a text over signals and fields.

The fix is usually small. Compute the value when you build the data, so the row reads a field
(`item.dateLabel`). Or make the helper a single expression. Or move the logic into a row type of its
own.

### Finding the reason

Development builds log the reason the first time a type falls back:

```
LoomList: rows of type "photo" are values-mode cells: they render in JS for each item they show
while scrolling. Reason: `formatDate` gets item data but is not compiled for LoomList
```

The same reason is listed in the DevTools **Compiler** tab
([Debugging](/guide/state/debugging#compiler)).

## State per item

State that belongs to an item (liked, expanded, a selected option, a download's progress) goes in a
signal inside the row. Inside a LoomList cell, `useLoomSignal` gives each item its own signal, so the
state follows the item, not the cell:

```tsx
function PostRow({post}: {post: Post}) {
  const liked = useLoomSignal(post.likedByMe);
  const expanded = useLoomSignal(false);
  return (
    <View>
      <Text numberOfLines={expanded.value ? undefined : 3}>{post.text}</Text>
      <Pressable onPress={() => (expanded.value = !expanded.value)}>
        <Text>{expanded.value ? 'Show less' : 'Show more'}</Text>
      </Pressable>
      <Pressable onPress={() => (liked.value = !liked.value)}>
        <Text style={{color: liked.value ? '#e0435f' : '#6b7a90'}}>{post.likes + (liked.value ? 1 : 0)}</Text>
      </Pressable>
    </View>
  );
}
```

Like a post, scroll it away, scroll back: it is still liked, even though a different cell may show it
now. A tap updates that row's views natively, and nothing renders. The initial value can come from the
item (`post.likedByMe`); native reads it, so an item nobody touched costs nothing.

State that belongs to the cell rather than the item (a press highlight, an in-progress animation)
should start over when the cell shows another item. Use React state, or a cell-scoped signal:

```tsx
const pressed = useLoomSignal(false, {scope: 'cell'});
```

State shared by many rows (the selected id, the signed-in user) belongs outside the list: in a
[store](/guide/state/stores), or passed as `extraData`.

## Taps and other events

While the list scrolls, native puts new items into cells and React renders nothing, so a cell may show
a different item than the one React last rendered it with. When the list comes to rest, every visible
row in that state renders once with the item it now shows, all in one React update. After that, the
row's handlers, the values it computed, its hooks and its effects belong to the item on screen.

```tsx
function PostRow({item}: {item: Post}) {
  useEffect(() => {
    analytics.view(item.id);
  }, [item.id]);
  return (
    <Pressable onPress={() => openPost(item.id)}>
      <Text>{item.title}</Text>
    </Pressable>
  );
}
```

A fling through a hundred posts runs none of this. When the list stops, each visible `PostRow` that
shows a new post renders once: the effect runs for that post, and a tap opens it with no render of its
own.

That render writes nothing to the views: native already shows every value it would write. Its cost is
the JavaScript of your row components, once per stop, never per frame of a scroll.

::: tip Think of a scoreboard and the scorer's book
The scoreboard changes the moment a point is scored; the scorer writes up the book in the break,
before anyone asks to see it. Native is the scoreboard: the views show each item as it scrolls in.
React is the book: it catches up with the rows on screen when the list stops, before a finger lands.
:::

A ref to a view inside a row points at the cell, whichever item it shows.

## Images

React Native's `Image` binds natively, so a `source` built from the item (`{uri: item.avatarUrl}`) changes the image as rows
recycle. Image components from libraries need an adapter to bind; without one, a row that passes them
item data falls back to values mode.

## Animating inserts and removals

Wrap the row in React's `<ViewTransition>` and rows move to their new place natively when items are
inserted, removed or change size, instead of jumping. It is the same API every list uses (see
[View transitions](/guide/motion/view-transitions)):

```tsx
import {ViewTransition} from 'react';

<LoomList
  data={messages}
  keyExtractor={m => m.id}
  renderItem={({item}) => (
    <ViewTransition>
      <Message item={item} />
    </ViewTransition>
  )}
/>
```

Only rows that stay move (250 ms, `'ease'`); new rows appear at once, and scrolling never animates.
`<ViewTransition default="none">` turns it off. A reused cell that takes another item snaps.
