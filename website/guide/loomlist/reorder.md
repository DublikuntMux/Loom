---
aside: false
---

# Reordering

LoomList can let users drag rows into a new order. The whole drag runs natively: the row follows the
finger, the rows around it make room, and the list scrolls when the finger nears an edge. Your
JavaScript is told once, at the drop.

## Turning it on

```tsx
<LoomList
  data={tasks}
  keyExtractor={t => t.id}
  renderItem={({item}) => <TaskRow task={item} />}
  reorderable
  onReorder={({key, fromIndex, toIndex}) => {
    const [moved] = tasks.splice(fromIndex, 1);
    tasks.splice(toIndex, 0, moved);
  }}
/>
```

A long press lifts a row. When the user drops it, `onReorder` reports the item's key, where it was and
where it went (and, in a list with sections, which section it went to).

## Confirming the move

After the drop, the row stays where the user put it while your app updates its data. When data arrives
with the item in its new place, the move is complete. If the new data doesn't put it there (your app
refused the move) or no new data arrives within a second, the rows animate back to the order your data
has.

To decide right away, call `settleReorder` on the list's ref: `true` keeps the move, `false` puts the row
back at once.

## Sections

`reorderScope="section"` keeps a drag inside its section. With `'list'`, the default, a row can be moved
into another section, and `onReorder` includes the section it landed in.

## Limits

- Full-width items in a grid can't be dragged.
- Masonry layouts can't be reordered.
- A row can't be dragged from one list into another.
