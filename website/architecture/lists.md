# LoomList

LoomList scrolls without JavaScript because the compiler proves, ahead of time, how each item reaches a
row's views. Native then binds any item into any recycled cell by running those proofs itself. This page
follows a row from the Babel plugin to the screen.

```
 Babel plugin (listBind)        JavaScript                     Worker thread                    UI thread
 ──────────────────────        ──────────                     ─────────────                    ─────────
 row component ──► binding      cells, rendered once     ──►   LoomListController
 programs over item fields      item fields, by path     ──►     LoomListCore plans a frame ──► one commit per step
                                signal writes            ──►     binds cells, lays rows out       (attach, patch,
                                                                                                    place)
                                ◄── list events, pool growth                       ◄── scroll offset, drag, refresh
```

## Binding programs

The `listBind` feature of `react-native-loom/babel` records, for every prop and text in a row, how its
value comes from the item. It emits that as a small program in a JSON form (`LoomListBind.h`):

```
["tpl", ["p", 0, 3], " likes"]      `${item.likes} likes`
["?", ["p", 0, 5], ["l", 1], ["l", 0.4]]   item.read ? 1 : 0.4
```

A program reads fields of the item (`["p", 0, slot]`), its previous or next item (sources 1 and 2, for
separators and grouping), its index, and item- or cell-scoped signals. It can use JavaScript's
operators, template literals, text children, property reads and pure string and number methods. Native
compiles each program once and evaluates it with JavaScript's semantics, including `String(number)`
formatting and what React shows for a text child. JavaScript sends each item's fields once, by path
slot. A row function the compiler did not compile for LoomList runs in values mode, described below.

## The core and the controller

Each list node owns two objects that run only on the worker:

- **`ListCore`** (`LoomListCore.h`) decides which item goes where. It keeps the keyed data, lays rows out relative to
  an anchor row (list, grid or masonry), tracks the window of placed rows, the virtual offset, jumps,
  sticky rows and the drag overlay. It knows nothing about views. Each row is measured as it is placed,
  so a plan is final: there are no measuring rounds and no staged jumps.
- **`ListController`** (`LoomListController.h`) turns the core's frame into mount operations. It holds a small pool of React
  cells per item type, binds an item into a cell by evaluating the cell's programs and patching only
  the values that changed, lays the cell out (`layoutRow`) as the core places it, and sends the step as
  one commit.

The host publishes the list's state (scroll offset, finger down, drag phase, pull to refresh) to a
`HostState` any thread can write. A new offset queues one worker step when none is queued. The
step reads the host state, plans, binds and measures rows as they are placed, and emits one commit.

## Recycling

A cell scrolled out of the window lingers: it stays where it is, still showing its item, because hiding
it would be one update now and another when it's reused. When another row needs a cell, the controller
prefers a free cell that already shows that item, then any free cell of the type, then steals one. A
lingering cell is hidden only when it could show something wrong: after a jump, a shift or a splice, or
when another cell now covers its place.

Item-scoped signals (`useLoomSignal` in a row, the default) are stored per item key, so state follows the
item across cells. Cell-scoped signals (`scope: 'cell'`) live in the cell and reset when it binds
another item.

## Values mode

When a row function was not compiled for LoomList, its cell runs in values mode: native assigns an item to
the cell, and JavaScript renders the cell for it. Before a touch reaches a cell, JavaScript reads the
cell-to-key table (written by the worker on every bind) and catches the cell up, so handlers always see
the item on screen.

## Offsets, jumps and anchors

The core lays rows out around an anchor, so rows above it can change size without moving what the user
sees. A pending shift from rows above moves the placed rows and the native offset together. The offset
the list reports is virtual, and `scrollToOffset` maps back through the inverse. A jump
(`scrollToIndex`, `initialScrollIndex`) places and measures the destination first, then sends one frame
that detaches the old rows and sets the offset.

## Reorder

A long press starts the drag overlay in the core. As the row's centre crosses a neighbour's midpoint,
the overlay order changes one step at a time and the controller moves the cells. On release the overlay
stays until data with the same order arrives (`settleOverlay`), `settleReorder` decides, or a second
passes and the rows return to the JavaScript order.

Code: `react/renderer/loom/list/` (`LoomListCore`, `LoomListController`, `LoomListBind`), and
`src/Libraries/Lists/LoomList.js` on the JavaScript side.
