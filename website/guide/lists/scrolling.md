---
aside: false
---

# Scrolling

This page covers where a list starts, how to scroll it from code, how to build a chat that stays at the
newest message, loading more items as the user nears either end, and knowing which items are visible.

## Where the list starts

A list starts at the top unless you tell it otherwise. To open at an item, give its key or its index,
and where it should sit in the viewport:

```tsx
<LoomList initialScrollKey={lastReadId} initialScrollAlign="center" ... />
```

`initialScrollIndex` does the same by index, and `initialScrollOffset` starts at a pixel offset. The
first frame already shows the right rows, with no jump.

## Scrolling from code

Take a ref to the list:

```tsx
const list = useRef<LoomListHandle>(null);

<LoomList ref={list} ... />

list.current?.scrollToKey({key: messageId, animated: true, align: 'center'});
list.current?.scrollToIndex({index: 0, animated: true});
list.current?.scrollToOffset({offset: 0});
list.current?.scrollToEnd({animated: true});
list.current?.scrollToStart();
```

A jump to an item far away lands on the item, even when the rows in between have never been measured.

`getAnchor()` returns the first visible item's key and index and how far into it the list is scrolled.
Save it to restore the position later with `initialScrollKey`.

## Chats

A chat combines three props:

```tsx
<LoomList
  data={messages}
  keyExtractor={m => m.id}
  renderItem={({item, previous}) => <Bubble message={item} grouped={previous?.from === item.from} />}
  initialScrollIndex={messages.length - 1}
  initialScrollAlign="end"
  alignItemsAtEnd
  maintainScrollAtEnd
  onStartReached={loadOlder}
/>
```

- `alignItemsAtEnd` keeps a short conversation at the bottom of the screen.
- `maintainScrollAtEnd` follows new messages: when an item is added at the end while the user is at the
  end, the list scrolls to show it. "At the end" means within a tenth of a viewport of it; pass
  `{threshold: 0.5}` to widen that to half a viewport. A user who scrolled up to read is left where they
  are.
- `onStartReached` loads history as the user scrolls up. Adding items at the start doesn't move what
  the user is looking at.

## Loading more

```tsx
<LoomList onEndReached={loadMore} onEndReachedThreshold={1} ... />
```

`onEndReached` fires when the end of the content is within `onEndReachedThreshold` viewports of the
visible area (one viewport by default). `onStartReached` and `onStartReachedThreshold` do the same at
the start. Each receives how far away the end is, in pixels.

## Which items are visible

`onViewableItemsChanged` reports the items that came into view and those that left. It is computed in
native code, at most every 100 milliseconds while scrolling and once when the scroll stops.

`onItemsShown` is for work that should happen per item but not during a fling: fetching a thumbnail's
metadata, logging an impression. It receives the keys that came into view, in one batch, once the
scroll settles.

## Pull to refresh

Pass a `RefreshControl` as you would to a ScrollView:

```tsx
<LoomList refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />} ... />
```

The list draws its own native refresh indicator from the control's props.
