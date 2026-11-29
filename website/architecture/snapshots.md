---
aside: false
---

# Snapshots and hydration

How the [first-screen snapshot](/guide/snapshots) works inside Loom: capture, the store, replay
before JavaScript, and hydration. For the user-facing behaviour see the guide; for regions see
[LoomShell](/guide/loom-shell).

The pieces:

| Piece | Where | Role |
|---|---|---|
| Capture records | `LoomSnapshot.js` | JS-side records of each placed node: tag, host type, props digest, text |
| Export | `core/LoomRendererSnapshot.cpp` | Walks the native tree, prunes it, builds placeholders |
| Store | `core/LoomSnapshot.{h,cpp}` | Files, index, environment, preload, counters |
| Replay | `LoomBindingJSI.cpp`, `LoomRenderer::replaySnapshot` | Builds the saved tree natively before React runs |
| Platform mount | iOS `RCTSurfacePresenter.mm`, Android `FabricUIManager` and `LoomViewApplier` | Starts the replay, shows it, signals the first frame |
| Hydration | `LoomRenderer.js`, `LoomHostConfig.js` | React adopts the replayed nodes |
| Events | `LoomEventManager.cpp` | Drops, defers and replays events for nodes not yet adopted |

## Capture

<LoomDiagram name="snapshotcapture" />

**JavaScript.** `LoomSnapshot.arm(rootTag)` runs on the first render of a root that has nothing to
hydrate, and only when the `snapshot` setting is on. From then on `LoomHostConfig` calls
`record(node)` when it places a node and `refresh(node)` when an update or a text change touches
one. A record is `{tag, type, nativeType, hash, text, shell, sb, se}`:

- `type` is what React passed as the host type, and `nativeType` is the renderer's type (an elided
  `Text` is `LoomText` to React and `RCTText` or `RCTVirtualText` natively).
- `hash` is a 32-bit FNV-1a over the JS-form props: keys in order, `style` flattened and registered
  style ids resolved, functions as a marker, signals read with `peek`, `children` and `ref`
  ignored, and the top-level `nativeID` ignored because Reanimated numbers animated views with a
  counter that depends on render order.
- `shell` is `{id, color}` for a [LoomShell](/guide/loom-shell) root.
- `sb` and `se` mark Suspense boundaries. A boundary is not a host node, so `capture` reads them
  from the root fiber: the first host node inside a settled boundary opens it and the last closes
  it. (react-native-screens wraps each screen in one.)

Unsafe props are detected while recording (`unsafePropName`): a host object, an object holding
functions, or one nested deeper than six levels, among the props the view config declares. If any
node has one, `capture` sends nothing and calls `loomSnapshotDisable(route)`.

Recording is bounded: it stops after 20,000 records or 20 seconds without a `capture`.

**Native export.** `capture` calls `loomSnapshotCapture(rootTag, route, rows, maxAgeMs)`, and a
worker job runs `LoomRenderer::exportSnapshot(rootTag, shells)`:

1. Pruning, from the computed layout. For each container, children are kept up to the last one that
   starts within the window plus the margin (`1.0` windows by default), and at least `2` past the
   fold. Only a tail is cut. A container with a `justifyContent` other than flex-start or
   space-between is not cut. The frames are used only for these decisions; the file holds no layout.
2. A preorder walk of what is kept, parents before children, copying each node's component name
   and merged props. Raw text keeps its text.
3. For a shell root, the subtree is replaced by a flat layer of placeholders (see
   [LoomShell](/guide/loom-shell)). Their tags start above every real tag, in the same parity.
4. The worker adds the environment (app version, scheme, locale, window size, font scale), the
   capture time and `maxAgeMs`, merges each record's `type`, `nativeType`, `hash` and boundary marks
   onto the node with the same tag, and calls `save`.

Tags in the JS renderer are even and start at 2; a text view takes two (its own and its raw text
child). Replay shifts every tag by `kReplayTagOffset = 1,000,000,000`, which keeps the parity and the
text-child convention, and keeps replayed tags clear of tags JS allocates.

## The store

`LoomSnapshotStore` is one process-wide object with a directory set by the platform host.

- Files: one JSON file per route and environment, named by a stable hash of both. Written to a
  temporary file and renamed.
- `index.json`: launch key to route, and per route its file, mismatch count, disabled flag and the
  app version it was disabled under.
- LRU: at most 8 routes; the least recently used enabled route is removed first. A disabled route is
  kept in the index so it stays disabled.
- Environment: app version, scheme, locale and font scale equal; width and height within 1 dp.
  Anything else deletes the file at load.
- Age: `capturedAtMs + maxAgeMs` in the past deletes the file at load. Default 24 hours.
- Version: the file format is versioned (currently 3); another version is a miss and is deleted.
- A corrupt file, or one that fails the shape check, is a miss.
- The hit path writes nothing: an index write was most of the load time, so the LRU stamp is
  refreshed by `recordHydrated` and the next capture.

`preload(launchKey)` reads and parses on a background thread; `takePreloaded` waits up to 1.5 s for
it and returns nothing if the environment changed since. One launch consumes it. Without a
preload, `load` runs synchronously at replay time.

## Replay

<LoomDiagram name="snapshotlaunch" />

`LoomBinding::startSnapshotReplay(uiManager, surfaceId)` is called from the platform when a surface
registers, before the surface starts and before JavaScript renders. If the binding does not exist
yet it queues the request and drains it when JS first asks. `startSnapshotReplayInternal`:

1. Returns if the `snapshot` setting is off, or a replay for the surface already started.
2. Takes the preloaded snapshot, or loads it, for the store's launch key and environment.
   No hit marks the surface `Failed` (a normal launch).
3. Submits a worker job. The job marks `snapshot_replay_begin`, runs
   `LoomRenderer::replaySnapshot(snapshot, kReplayTagOffset, surfaceId)`, builds the hydration
   mirror and marks `snapshot_replay_end`.

`replaySnapshot` checks the snapshot (unique non-zero tags, every child exists, no children on raw
text) before creating anything, so a corrupt file cannot leave half a tree. It creates the nodes
with a null instance handle, sets the children, and runs the surface's first commit
(`completeRoot`), which lays out and produces the mount batch. On an exception it empties the
root and commits, and the launch is normal.

The mirror is the same tree with the new tags and without props: `jsType`, `nativeType`,
`propsHash`, text, children and boundary marks. Placeholders are left out; a shell root lists them
separately. If a node has no JS record (no type), the mirror is dropped and logged, because it
cannot be hydrated.

### Mounting

The batch reaches views differently on each platform.

**iOS.** Registering a surface calls `startSnapshotReplay` in `RCTSurfacePresenter.mm`. The batches
arrive before the surface's root view exists and wait for it. They are then mounted in slices of at
most 4 ms (48 operations), one main-queue task each, so JavaScript's short synchronous hops to the
main queue are not stuck behind a replay of a few hundred views; batches JS sends meanwhile queue
behind the replay. `-LoomReplaySliceMs` changes the budget. After the last slice a
`CATransaction` completion block posts the `LoomSnapshotFirstFrame` notification, once per process.

**Android.** `ReactSurfaceImpl.start()` calls `FabricUIManager.loomPrefetchSnapshot(context)`
first, before the ReactInstance, runtime or Fabric binding exist. It builds the environment and
launch key (the launching intent's data URI, or `default`; the benchmark's `snapshotRoute` extra
overrides it) and starts `preload`, if snapshots are enabled. The replay starts when the surface is
registered with Fabric, before `surfaceHandler.start()`, and takes the preload. After the replay's
batch is applied, `LoomViewApplier` posts a `Choreographer` frame callback that fires
`LoomSnapshotEvents.fireFirstReplayedFrame()` once.

### Threading and ordering

- The load is off the critical path (preload) or on the calling thread (miss).
- Replay compute runs on the worker, in parallel with the bundle loading.
- JS's first `render` calls `loomSnapshotReplayed(rootTag)`, which returns the outcome, waiting for
  a replay in flight for up to 4 seconds. The wait is bounded by the replay, not by JS or layout.
  If it times out, the launch proceeds without hydrating.
- On iOS, JS commits queue behind the replay's batches, so they never reach views that do not exist
  yet.

### Measured sequence

Sony SO-01M, ms from process start; one device, one build, not universal:

| Step | ms |
|---|---|
| `ReactSurface.start` | ~85-100 |
| ReactInstance created | ~100 |
| Fabric binding registered | ~127 |
| Replay begin | ~134-152 |
| JS module evaluation ends | ~159-177 |
| Replay end | ~190-205 |
| First replayed frame | ~245-255 |

Replay compute is about 47-51 ms for a shell screen (403 nodes) and 77-93 ms for a plain snapshot
(830 nodes, 690 with the current prune).

## Hydration

<LoomDiagram name="snapshothydrate" />

When `LoomRenderer.render` creates a root it asks `loomSnapshotReplayed(rootTag)`. If the answer is
yes it sets `LoomSnapshot.setReplayed(true)`, reads the mirror with `loomHydrationTree(rootTag)` (it
is handed over once, then freed natively) and, if `createHydratable` can build it, creates the root
with `createHydrationContainer`. Otherwise it arms capture and uses `createContainer`.

`createHydratable` builds real `Instance` and `TextInstance` objects from the mirror, linked
as `firstHydratable` and `nextHydratable`, marked `placed` and with the replay tag as `nativeTag`.
If any root entry has neither a type nor text, it returns null and the launch is a normal one.

The host config implements React's hydration contract:

| Method | Behaviour |
|---|---|
| `canHydrateInstance(node, type, props)` | Matches when the node is not text and its host type equals `type`. Records whether the props digest differs |
| `canHydrateTextInstance(node, text)` | Matches only if the node is text and the string is equal |
| `hydrateInstance` | Resolves the native type, sets `currentProps`, writes `OP_ADOPT` (tag and the instance's side-table handle), and writes an update of the differing props, or only a changed `nativeID` |
| `canHydrateSuspenseInstance` and the Suspense walkers | Rebuild a boundary from the `sb`/`se` marks |
| `clearContainer` | React's client-render fallback: removes the root-level replay nodes |
| `commitHydratedContainer` | Reports `loomSnapshotHydrated`, leaves unadopted roots on a stale list, ends `isHydrating` |

A props difference is patched, not a mismatch. A type or text difference makes React discard that
part of the replay and render it itself.

### Adopt

`Adopt` is a commit opcode. When native applies it, the replayed node gets the instance handle and an
identity, registers its event target and reports its layout to React once (for views that report
only the first time, such as the safe-area provider). The first commit of a successful hydration
therefore consists of `Adopt` ops, plus updates for props that differ.

### Unclaimed nodes

A replayed node React never claims (a provider that renders its children only after its first
event) would stay next to the real ones. The first time a non-hydrating append or insert touches a
hydrated parent, `dropStaleMirror(parent)` writes a `Remove` for each of that parent's unadopted
mirror children, and for a shell root its placeholders, in the same commit buffer. Unadopted roots
go the same way at the first container append. A node React removes before adoption is removed
through the same path.

A compiled block's holes share one chain of replayed nodes. A hole that renders fewer nodes than the
capture recorded (a `{ready && <X />}` that is false now) leaves its extra nodes unclaimed: a claim
that fails inside a hole is retried at the next hole's first node (`nextHoleOf`, forward only and
within the same block), and `hydrateBlock` removes the hole's unclaimed nodes. A hole that renders
other nodes is still a mismatch.

### LoomList

A LoomList cell shows whatever item native bound into it, which React's render of the cell does not
reproduce. The mirror therefore treats a `LoomListView` host like a shell root: its replayed rows
are placeholders React claims none of. Hydration adopts the host alone and starts its controller
(`placed`, which sends the list's settings and data). `LoomList` renders no cells while hydrating,
and mounts them from a layout effect in the next commit, which removes the placeholders. A
Suspense boundary that ended on the list's last row ends on the host.

### Events

An event on a replayed node before adoption has no handle. Touch, pointer and mouse events
are dropped. Other events are kept in `LoomEventManager`, the latest of each type per node, up to
eight, and delivered when `registerTarget` runs for that node at adoption. iOS also re-delivers a
once-only report that a view sent before it had an event emitter.

### Mismatches and routes

React reports a hydration failure as a recoverable error, and React has already switched that root
to client rendering. The root's error handler recognizes it by React's own messages and calls
`loomSnapshotMismatch` once per root. The store counts it against the route captured at replay.
At two in a row (a successful hydration resets the streak) it disables the route, deletes the file
and stops capturing it. A new app version enables the route again. `LoomSnapshot.disable(route)`
does the same at once.

### Suspense and `isHydrating`

`isHydrating()` is true from the moment the tree is taken until React has hydrated the container
and every Suspense boundary it claimed, because React hydrates a boundary's content in a later pass.
`LoomShell` reads it once at first render.

## Marks

`snapshot_replay_begin`, `snapshot_replay_end`, `snapshot_first_frame`, `snapshot_hydrate_end`, and
the load, read and parse durations. `snapshot_first_frame` is recorded at replay end by the core;
the platform events (`LoomSnapshotFirstFrame`, `FirstFrameListener`) are the true first-frame
signals. With `snapshotTrace` the same steps also log a line each.

## Settings

| Setting | Android | iOS |
|---|---|---|
| `snapshot` | `debug.loom.snapshot`, manifest `loom.snapshot` | `LoomSnapshot` default or launch argument, `Loom` dictionary |
| `snapshotTrace` | `debug.loom.snapshot_trace` | `LoomSnapshotTrace` |
| Prune margin | `debug.loom.prune_margin` | `LOOM_PRUNE_MARGIN` |
| Rows past the fold | `debug.loom.prune_min_rows` | `LOOM_PRUNE_MIN_ROWS` |

## Related

- [JS renderer architecture](/architecture/js-renderer)
- [Configuration](/reference/configuration)
- [Benchmarks](/benchmarks)
