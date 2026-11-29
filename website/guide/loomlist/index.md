---
aside: false
---

# LoomList

LoomList is a list component whose scrolling runs no JavaScript. Rows are ordinary React components;
Loom renders a few of each kind once and then reuses them natively for every item that scrolls into
view. Read this section if your app has feeds, chats, or long lists that stutter on Android, or if you
want per-row state (liked, expanded, selected) without re-rendering rows.

```tsx
import {LoomList} from 'react-native-loom';

<LoomList
  data={posts}
  keyExtractor={post => post.id}
  renderItem={({item}) => <PostRow post={item} />}
/>
```

## Why

React Native's lists render rows in JavaScript. FlatList mounts a new row component for each item
that comes into view and unmounts the ones that leave. FlashList reuses mounted rows, but each reused
row still renders again in JavaScript with its new item. Either way, scrolling fast means JavaScript
working every frame, and on a phone where JavaScript is slow that work is what you see: blank rows,
dropped frames, and taps that wait.

LoomList moves that work to native code. Each row type has a small pool of cells. A cell is your row
component, rendered once with a real item. The Babel plugin records how the item reaches the row's
views (this text shows `item.title`, this view is hidden when `item.image` is empty, this count is
`item.likes + 1` when liked), and native code evaluates those recorded bindings to show any other item
in the same cell. Scrolling picks a free cell, applies the next item's values and lays the row out,
all off the JavaScript thread.

<LoomDiagram name="listcells" />

JavaScript still runs, but only when something happens that needs it:
- the data changes: the list sends the changed fields to native, and no row renders;
- the user taps a row: that row renders once with the item it shows, then the handler runs;
- a row's own state changes, for example a like;
- the pool needs another cell for a row type.

## When a row can't be bound

Not every row can be compiled this way. If a row's output depends on the item in a way the plugin
can't follow (an unknown function call over item data, the item passed to a hook), that row type falls
back to **values mode**: its cells render in JavaScript for each item they show, the way FlashList
works. The list stays correct; that type just scrolls with JavaScript. Development builds log the
reason once and show it in DevTools, so you can fix it.
[Rows and state](/guide/loomlist/rows) explains what can be bound.

<LoomDiagram name="listmodes" />

## What it supports

- Vertical and horizontal lists, grids and masonry layouts, full-width items in a grid.
- Sections with sticky headers, sticky items, list headers, footers and an empty view.
- Starting at an item, scrolling to an item or offset, keeping the bottom of a chat in view.
- Pagination in both directions, viewability, and an event for items that came into view.
- Pull to refresh, and drag to reorder.
- Per-item state that survives scrolling, and Loom stores as data.
- First-screen snapshots: the visible rows appear before JavaScript loads.

## Requirements

LoomList needs the Loom JS renderer and the Babel plugin (`react-native-loom/babel`), which records
the row bindings. It doesn't work on React Native's own renderer.

## The section

| Page | Read it to |
|---|---|
| [Getting started](/guide/loomlist/basics) | Render a list, choose row types, add headers |
| [Rows and state](/guide/loomlist/rows) | Write rows that bind natively, and keep state per item |
| [Layouts](/guide/loomlist/layouts) | Grids, masonry, horizontal lists, sections, sticky rows |
| [Scrolling](/guide/loomlist/scrolling) | Initial position, scrolling from code, chats, pagination |
| [Reordering](/guide/loomlist/reorder) | Let users drag rows into a new order |
| [Coming from FlatList](/guide/loomlist/migrating) | Move an existing list over |
