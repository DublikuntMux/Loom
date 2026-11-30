---
aside: false
---

# Getting started

This page renders a first LoomList and covers the props every list uses: data, keys, rows, row types,
size estimates, and the header, footer and empty views.

## A first list

```tsx
import {LoomList} from 'react-native-loom';

type Message = {id: string; author: string; text: string};

export function Messages({messages}: {messages: Message[]}) {
  return (
    <LoomList
      data={messages}
      keyExtractor={m => m.id}
      renderItem={({item}) => <MessageRow message={item} />}
      estimatedItemSize={72}
    />
  );
}

function MessageRow({message}: {message: Message}) {
  return (
    <View style={styles.row}>
      <Text style={styles.author}>{message.author}</Text>
      <Text>{message.text}</Text>
    </View>
  );
}
```

`keyExtractor` is required. Keys identify items across data changes, so they must be unique and
stable: a message keeps its key when the list around it changes.

## What renderItem receives

`renderItem` gets the item and its index, plus the neighboring items, so a row can draw a separator or
group consecutive messages without looking anything up:

```tsx
renderItem={({item, previous}) => (
  <MessageRow message={item} grouped={previous?.author === item.author} />
)}
```

In a list with sections, it also gets the item's section ([Layouts](/guide/loomlist/layouts#sections)).

## Row types

Cells are reused between items of the same type. If your list has rows of different shapes (a photo
post and a text post, a date separator between messages), tell LoomList the type of each item:

```tsx
<LoomList
  data={feed}
  keyExtractor={p => p.id}
  getItemType={p => p.kind}   // 'photo' | 'text' | 'ad'
  renderItem={({item}) =>
    item.kind === 'photo' ? <PhotoPost post={item} /> : item.kind === 'ad' ? <Ad ad={item} /> : <TextPost post={item} />
  }
/>
```

The rule is the same as for Android's RecyclerView: the root element that `renderItem` returns should
depend only on the item's type. The list checks this for every item it binds. If items of one type
choose different roots, that type falls back to [values mode](/guide/loomlist/rows#what-doesn-t),
and the reason tells you to return the choice from `getItemType`. Within a row, anything can still vary
per item: a hidden view, a different text, a different color.

## Size estimates

Rows are measured as they are laid out, and each item's size is remembered. Before a row of a type has
been measured, the list uses the average of that type, then the average of the list, then
`estimatedItemSize` (64 if you don't set it). A close estimate makes the scroll bar and jumps to far
items accurate from the start. Give a list `listId`, and its measured average is remembered for the
next time a list with that id mounts.

## Header, footer and empty view

```tsx
<LoomList
  data={results}
  keyExtractor={r => r.id}
  renderItem={({item}) => <ResultRow result={item} />}
  ListHeaderComponent={<SearchSummary />}
  ListFooterComponent={loadingMore ? <Spinner /> : null}
  ListEmptyComponent={<EmptyState />}
/>
```

Each takes an element or a component, and each scrolls with the list.

## Padding and gaps

`contentContainerStyle` sets the padding around the content; LoomList uses only its padding values and
warns in development about anything else in it. `itemGap` puts space between rows.

## Data that isn't items

A row reads its item through the bindings, so changing an item updates its row without a render. A
value that isn't part of the items but changes what rows show (a selected id, a theme) should be passed
as `extraData`. When `extraData` changes, the cells render again with their items, once, not on every
scroll.

## Using a store

A [Loom store](/guide/signals/stores) works as data. The plugin hands the list a snapshot of the
array, and when an item changes, LoomList sends only that item's changed fields to native:

```tsx
<LoomList data={app.inbox.messages} keyExtractor={m => m.id} renderItem={({item}) => <MessageRow message={item} />} />
```
