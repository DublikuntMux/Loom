---
aside: false
---

# Snapshots and hydration

::: warning Experimental
First-screen snapshots are experimental and under development. Their behavior, APIs and stored format can change between releases. Use them with care: a snapshot is a copy of what was on screen, saved on the device. Keep private data out of it by marking such screens `sensitive`, wrapping private parts in [LoomShell](/guide/startup/loomshell), and calling `clearAll()` on logout ([Privacy](/guide/startup/privacy)).
:::

This page follows a [first-screen snapshot](/guide/startup/) through its life: what is recorded
while the app runs, what the file holds, how native draws it on the next launch before JavaScript
has loaded, and how React then takes the views over instead of creating them again. It is for
contributors. For regions with placeholders, see [LoomShell](/guide/startup/loomshell).

```text
launch 1   React renders ─▶ LoomSnapshot.capture('home') ─▶ native exports the tree ─▶ file
launch 2   surface starts ─▶ native replays the file (no JS yet) ─▶ first frame
           JS loads ─▶ React renders the same screen ─▶ hydrates: adopts each replayed view
```

| Piece | File |
|---|---|
| Capture records (JavaScript) | `LoomSnapshot.js` |
| Export: walk, prune, placeholders | `LoomRendererSnapshot.cpp` |
| The store: files, index, environment, preload | `LoomSnapshot.cpp` |
| Replay | `LoomBindingJSI.cpp`, `LoomRenderer::replaySnapshot` |
| Mounting the replay | iOS `RCTSurfacePresenter.mm`; Android `FabricUIManager` and `LoomViewApplier.kt` |
| Hydration | `LoomRenderer.js`, `LoomHostConfig.js` |
| Events before adoption | `LoomEventManager.cpp` |

## 1. Capture

<LoomDiagram name="snapshotcapture" />

### What JavaScript records

When the `snapshot` setting is on, `LoomSnapshot.arm(rootTag)` runs on the first render of a root that
has nothing to hydrate. From then on, the host config calls `record(node)` when it places a node and
`refresh(node)` when an update or a text change touches one:

```js
// one record per placed host node
{tag: 412, type: 'LoomText', nativeType: 'RCTText', hash: 2918834410, text: '', shell: null, sb: 0, se: 0}
```

| Field | Meaning |
|---|---|
| `type`, `nativeType` | What React passed as the host type, and what native created (an elided `Text` is `LoomText` to React and `RCTText` natively) |
| `hash` | A digest of the props as JavaScript holds them, compared again at hydration |
| `shell` | `{id, color}` for a [LoomShell](/guide/startup/loomshell) root |
| `sb`, `se` | Suspense boundaries opened and closed here, read from the root fiber |

The digest is a 32-bit FNV-1a over the props:
- keys in order, with `style` flattened and registered styles resolved;
- functions as a marker, and signals read with `peek()`;
- `children` and `ref` skipped, and so is the top-level `nativeID`, because Reanimated numbers
  animated views by render order.

Only JavaScript computes it, both at capture and at hydration. Native never hashes props.

Recording stops after 20,000 records, or 20 seconds without a `capture`.

### What native exports

`LoomSnapshot.capture(route)` calls `loomSnapshotCapture(rootTag, route, rows, maxAgeMs)`. A worker
job then runs `LoomRenderer::exportSnapshot` in four steps:

1. **Prune below the fold, from the computed layout.**
   - Each container keeps its children up to the last one that starts within the window plus a
     margin (one window by default), and at least 2 past the fold.
   - Only a tail is cut. A paragraph is kept or dropped whole, because its text runs have no layout
     of their own.
   - A container whose `justifyContent` isn't `flex-start` or `space-between` isn't cut at all.
   - Frames are only used to decide; the file holds no layout.
2. **Walk what is kept in preorder,** copying each node's component name and merged props.
3. **Replace each LoomShell root's subtree** with a flat layer of placeholders.
4. **Merge in each JavaScript record by tag, add the environment, and save.**

A prop JSON can't carry doesn't refuse the capture. That covers a host object, an object holding
functions, or one nested deeper than six levels. The prop is left out of the node, and hydration
writes it when the view is adopted.

## 2. The file and the store

One snapshot file, trimmed:

```json
{
  "version": 6, "routeKey": "notes", "appKey": "LoomBenchApp", "appVersion": "1.0", "buildNumber": "1",
  "scheme": "dark", "locale": "en-US", "fontScale": 1, "width": 360, "height": 950, "variant": "",
  "capturedAtMs": 1795955234092, "maxAgeMs": 86400000,
  "rootChildren": [672],
  "nodes": [
    {"tag": 672, "component": "RCTView", "jsType": "RCTView", "nativeType": "RCTView",
     "props": {"pointerEvents": "box-none", "flex": 1}, "propsHash": 535776146, "children": [670],
     "isText": false, "text": "", "placeholder": false, "boundaryOpen": 0, "boundaryClose": 0}
  ]
}
```

`LoomSnapshotStore` is one process-wide object, in a directory the platform host sets:

```text
<snapshot dir>/
  index.json        launch key → route; per route its files, mismatch counts, disabled flags
  9c1d2e7a.json     one file per (route, environment), named by a hash of both
```

**What makes a file a hit:**

| Check | Runtime snapshot | Bundled snapshot (from the app's `loom-snapshots` assets) |
|---|---|---|
| App version, build, OS version | Equal | Any app version and build; the same OS major version |
| Color scheme, variant | Equal | Equal |
| Locale | Equal | Same language |
| Font scale | Equal | Within 0.15 |
| Window size | Equal within 1 dp | Any width; captured height × (1 + prune margin) ≥ launch height; closest size wins |
| Age | Under `maxAgeMs` (default, and `0`, mean 24 h) | No limit |
| Format version | Equal to `Snapshot::kVersion` | Equal |

The runtime store is searched before the bundled files. A miss on a runtime file deletes it at load,
and so does a corrupt file or one that fails the shape check.

**Limits.**
- **At most 16 files, and at most 4 environments per route.** The least recently used enabled file
  goes first.
- **A disabled entry stays in the index,** so it stays disabled.
- **Files are written to a temporary name and renamed.**
- **A hit writes nothing.** The LRU stamp is refreshed later, by hydration and the next capture.

## 3. Replay before JavaScript

<LoomDiagram name="snapshotlaunch" />

**Preload.** The file is read and parsed early, on a background thread. On Android this starts in
`ReactSurfaceImpl.start()`, before the React instance or the runtime exist. The launch key is
`LoomSnapshotEvents.setLaunchKey`, else the launching intent's data URI, else `default`. At replay,
`takePreloaded` waits for it for up to 1.5 s. Without a preload, the replay loads the file itself.

**Replay.** When a surface registers, the platform calls
`LoomBinding::startSnapshotReplay(uiManager, surfaceId)`, before the surface starts and before
JavaScript renders:

1. **Check it's wanted.** If `snapshot` is off, or this surface already replayed, return.
2. **Find the snapshot.** Take the preloaded file, or load one. No hit marks the surface `Failed`,
   which means a normal launch.
3. **Run the replay as a worker job.** The job calls
   `LoomRenderer::replaySnapshot(snapshot, kReplayTagOffset, surfaceId)`:
   - **check the tree first** (unique non-zero tags, every child exists, raw text has no children),
     so a corrupt file can't leave half a tree;
   - **create the nodes, shifting every tag** by `kReplayTagOffset` (1,000,000,000). That keeps
     JavaScript's even-tag and `tag + 2` text conventions, and keeps replayed tags clear of new ones.
     The nodes have no instance handle;
   - **run the surface's first commit:** layout and the mount batch;
   - **build the hydration mirror,** the same tree without props, for JavaScript.

**Mounting.**
- **iOS:**
  - The batches wait for the surface's root view.
  - They mount in slices of at most 4 ms (48 operations), one main-queue task each. JavaScript's
    short synchronous hops to the main queue aren't stuck behind a long replay.
  - A `CATransaction` completion posts `LoomSnapshotFirstFrame` once.
- **Android:** after the replay's batch is applied, `LoomViewApplier` posts a `Choreographer` callback
  that fires `LoomSnapshotEvents.fireFirstReplayedFrame()` once.

**Ordering.** JavaScript's first `render` asks `loomSnapshotReplayed(rootTag)`. The answer comes as
soon as the mirror is built, not when the replay is drawn, and the call waits at most 4 s for a
replay in flight. React then renders against the mirror while the replay's layout and mounting
finish. JavaScript's commits queue behind the replay on the worker (and, on iOS, behind its mount
slices), so they never reach views that don't exist yet.

## 4. Hydration

<LoomDiagram name="snapshothydrate" />

```js
// LoomRenderer.render, simplified
if (loomSnapshotReplayed(rootTag)) {
  const mirror = loomHydrationTree(rootTag);        // handed over once, then freed natively
  const first = createHydratable(mirror);           // real Instances, placed, with the replay tags
  if (first !== null) {
    root = createHydrationContainer(element, first, …);
  }
}
// otherwise: arm capture and createContainer as usual
```

React walks the replayed instances as it renders, through the host config's hydration methods:

| Method | What it does |
|---|---|
| `canHydrateInstance(node, type, props)` | Matches when the host type is the same, and notes whether the props digest differs |
| `canHydrateTextInstance(node, text)` | Matches only the same string |
| `hydrateInstance` | Sets `currentProps`, writes `ADOPT` (tag, instance handle), and an `UPDATE` of the props that differ |
| Suspense hydration methods | Rebuild boundaries from the `sb`/`se` marks |
| `clearContainer` | React's fallback to a client render: removes the root-level replayed nodes |
| `commitHydratedContainer` | Reports `loomSnapshotHydrated` and ends `isHydrating` |

So the first commit of a successful hydration is mostly `ADOPT` ops:

```text
ADOPT   tag=1000000672  side[0]=fiber      # the node gets its instance handle and event target
ADOPT   tag=1000000670  side[1]=fiber
UPDATE  tag=1000000412  {accessibilityLabel: "3 unread"}   # a prop that changed since the capture
```

A props difference is patched. A type or text difference is a mismatch: React discards that part of
the replay and renders it itself.

**Adopting a node** gives it its instance handle and identity, and registers its event target. The
node also reports its layout to React once, for views that only report the first time, such as the
safe-area provider.

**Nodes React never claims** would otherwise stay next to the real ones. That happens with a provider
that renders its children only after its first event. The first time a normal append or insert
touches a hydrated parent, `dropStaleMirror(parent)` writes a `REMOVE` for each child of that parent
that was never adopted, in the same commit. In a folded block, a hole that now renders fewer nodes
than were captured (`{ready && <X />}` that is false now) has its extra nodes removed the same way.

**LoomList.** A cell shows whatever item native bound into it, and React's render of the cell can't
reproduce that. So the mirror treats a `LoomListView` like a shell root: its replayed rows are
placeholders that React claims none of. Hydration adopts the list's host view alone and starts its
controller. The rows mount in the next commit, which removes the placeholders.

**Events before adoption.** A replayed node with no instance handle can't deliver an event:
- **Touch, pointer and mouse events are dropped.**
- **Other events are kept,** the latest of each type per node, up to eight. They're delivered when
  the node is adopted.

**Suspense and `isHydrating`.** React normally hydrates a Suspense boundary's content in a later,
idle pass. `hydrateClaimedBoundaries` (`LoomRenderer.js`) hydrates each boundary right after the
commit that claimed it instead, with `attemptSynchronousHydration`. `isHydrating()` stays true until
the container and every claimed boundary are hydrated; `LoomShell` reads it once at first render.

## When hydration fails

React reports a hydration failure as a recoverable error, and it has already switched that root to
a client render. The root's error handler recognizes React's messages and calls
`loomSnapshotMismatch` once per root:
- **A mismatched runtime snapshot is deleted at once**, so it is never replayed again. The next
  normal launch captures a new one.
- **A runtime snapshot is disabled after two mismatches in a row** (a successful hydration resets
  the count). That environment stops being captured. Other environments of
  the route aren't affected, and a new app version or build enables it again.
- **A bundled snapshot is disabled for the current build after one mismatch.** The next normal
  launch's `capture` saves a runtime snapshot, which is preferred from then on.
- **`LoomSnapshot.disable(route)`** does the same, at once.

## Tracing

The core records `snapshot_replay_begin`, `snapshot_replay_end`, `snapshot_first_frame` and
`snapshot_hydrate_end`, plus the load, read and parse durations. The platform events
(`LoomSnapshotFirstFrame` on iOS, `FirstFrameListener` on Android) are the real first-frame signals.
With `snapshotTrace` on, each step also logs a line.

| Setting | Android | iOS |
|---|---|---|
| `snapshot` | `debug.loom.snapshot`, manifest `loom.snapshot` | `LoomSnapshot` default or launch argument, `Loom` dictionary |
| `snapshotTrace` | `debug.loom.snapshot_trace` | `LoomSnapshotTrace` |
| `snapshotIgnoreSystemScheme` | `debug.loom.snapshot_ignore_system_scheme` | `LoomSnapshotIgnoreSystemScheme` |
| Prune margin | `debug.loom.prune_margin` | `LOOM_PRUNE_MARGIN` |
| Rows past the fold | `debug.loom.prune_min_rows` | `LOOM_PRUNE_MIN_ROWS` |
