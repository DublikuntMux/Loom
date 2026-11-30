---
aside: false
---

# Layouts

LoomList lays out rows in native code, so every layout scrolls without JavaScript. This page covers
horizontal lists, grids, masonry, full-width items, sections and sticky rows.

## Horizontal lists

```tsx
<LoomList horizontal data={stories} keyExtractor={s => s.id} renderItem={({item}) => <Story story={item} />} />
```

Everything else works the same along the other axis: sizes, gaps, padding and scrolling to an item.

## Grids

`numColumns` turns a list into a grid. `columnGap` and `itemGap` set the space between columns and
between rows:

```tsx
<LoomList
  data={photos}
  keyExtractor={p => p.id}
  numColumns={3}
  columnGap={2}
  itemGap={2}
  renderItem={({item}) => <Thumbnail photo={item} />}
/>
```

## Masonry

Add `masonry` to a grid, and each item goes into the shortest column instead of a row. Use it for items
of different heights, like a photo wall:

```tsx
<LoomList data={pins} keyExtractor={p => p.id} numColumns={2} masonry renderItem={({item}) => <Pin pin={item} />} />
```

## Full-width items

In a grid or masonry layout, `getItemSpan` makes an item span every column, for example a section
title or a banner:

```tsx
getItemSpan={item => (item.kind === 'banner' ? 'full' : 1)}
```

## Sections

Pass `sections` instead of `data`. Each section has its own `data` array, and anything else you put on
it is available to the section's header, footer and rows:

```tsx
<LoomList
  sections={[
    {title: 'Today', data: today},
    {title: 'Earlier', data: earlier},
  ]}
  keyExtractor={n => n.id}
  renderSectionHeader={({section}) => <Text style={styles.header}>{section.title}</Text>}
  renderItem={({item, section}) => <NotificationRow notification={item} />}
  stickySectionHeaders
/>
```

`stickySectionHeaders` keeps the current section's header pinned to the top until the next one pushes
it away. `renderSectionFooter` adds a footer after each section.

## Sticky items

Any item can stick to the top as the list scrolls under it:

```tsx
isStickyItem={item => item.kind === 'date'}
```

## Content at the end

`alignItemsAtEnd` places content that is shorter than the list at its end instead of its start. Chats
use it so that the first few messages sit at the bottom, next to the input
([Scrolling](/guide/loomlist/scrolling#chats)).
