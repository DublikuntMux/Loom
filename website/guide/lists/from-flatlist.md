---
aside: false
---

# Coming from FlatList

LoomList takes most of FlatList's props with the same names and meanings, so moving a list over
usually means changing the import and the props listed below. This page lists what changes and what to check afterwards.

## Change the import

```tsx
import {LoomList} from 'react-native-loom';

<LoomList data={items} keyExtractor={i => i.id} renderItem={({item}) => <Row item={item} />} />
```

`keyExtractor` is required: LoomList identifies items by key, not by position.

## Props that map directly

`data`, `renderItem`, `keyExtractor`, `horizontal`, `numColumns`, `ListHeaderComponent`,
`ListFooterComponent`, `ListEmptyComponent`, `initialScrollIndex`, `onEndReached`,
`onEndReachedThreshold`, `onViewableItemsChanged`, `refreshControl`, `extraData` and
`contentContainerStyle` (its padding) work as you know them. SectionList's `sections`,
`renderSectionHeader`, `renderSectionFooter` and `stickySectionHeaders` work the same way too.
FlashList's `getItemType` and `estimatedItemSize` work the same as in FlashList.

## Props to replace

| FlatList | LoomList |
|---|---|
| `inverted` | same (flips the list as FlatList does; not with sticky rows or `reorderable`). For a chat, `alignItemsAtEnd` and `maintainScrollAtEnd` keep normal order ([Chats](/guide/lists/scrolling#chats)) |
| `getItemLayout` | accepted, not needed: rows are measured natively as they are placed |
| `stickyHeaderIndices` | same (ListHeaderComponent is index 0), or `isStickyItem` |
| `maintainVisibleContentPosition` | accepted, always on: adding items above doesn't move what the user sees (`autoscrollToTopThreshold` is ignored) |
| `viewabilityConfig` | same: `itemVisiblePercentThreshold`, `viewAreaCoveragePercentThreshold`, `minimumViewTime` |
| `ItemSeparatorComponent` | draw it in the row, using `previous` or `next` from `renderItem` |

Development builds warn about props LoomList doesn't support.

## Check your rows

The one real change is that rows are recycled natively. After switching, open the screen in a
development build and scroll. If a row type falls back to values mode, the console and the DevTools
Compiler tab say why, and [Rows and state](/guide/lists/rows#what-doesn-t) lists the usual fixes.
A list whose rows all bind scrolls with no JavaScript at all.

If your rows kept state with `useState` (liked, expanded), that state now belongs to the cell and
starts over when the cell shows another item. Move it to `useLoomSignal`, which keeps it per item
([State per item](/guide/lists/rows#state-per-item)).
