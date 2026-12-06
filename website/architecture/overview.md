# Architecture overview

This section is for contributors and library authors who want to know how Loom works inside. This
page is the map: the path from a React render to pixels, which thread does what, and where each
feature plugs in. Each feature then has its own page.

## From React to pixels

```text
 JavaScript                          C++ (worker thread)                  Main thread
┌──────────────────────┐   commit   ┌────────────────────────────┐ batch ┌──────────────────────┐
│ React                │ ─────────▶ │ LoomRenderer               │ ────▶ │ View applier         │
│  └ JS renderer       │  (buffer   │  reconcile changed nodes   │       │  create, update,     │
│    (ReactFabric, or  │   or host  │  Yoga layout, text measure │       │  insert, remove,     │
│     Loom's own)      │   calls)   │  emit one batch of view ops│       │  layout: one call    │
└──────────────────────┘            └────────────────────────────┘       └──────────────────────┘
```

1. **React renders, and a JavaScript renderer turns the commit into host calls.** By default that's
   React Native's `ReactFabric` (patched for Loom), which calls `createNode`, `cloneNode…`,
   `appendChild` and `completeRoot`. Loom answers these with `LoomBinding.cpp`, in place of Fabric's
   `UIManagerBinding`. With `jsRenderer: 'loom'`, Loom's own JS renderer writes the whole commit as
   one compact buffer instead ([JS renderer](/architecture/js-renderer)). That buffer has no React in it, so another UI
   framework can be plugged in on top of it ([Building a renderer](/architecture/renderers)).
2. **`LoomRenderer.cpp` keeps a mutable node tree.** A commit reconciles only the nodes that changed,
   runs Yoga layout and text measurement on what needs it, and emits one batch of view operations.
3. **The worker runs step 2 on its own thread.** Small commits skip it and run inline, where handing
   off would cost more than the work itself.
4. **The view applier applies the batch on the main thread in one call** (`LoomViewApplier.kt` on
   Android; on iOS, `RCTSurfacePresenter.mm` receives the batch and mounts it). On Android, props cross from C++ to Java packed into an
   int array, not as one map per view. Each view's `finalizeUpdates` runs once per commit, after all
   of its updates, as in Fabric.

A commit costs what changed:
- React's prop and text updates patch their nodes in place, with no clones of their ancestors.
- The tree tracks which nodes need preparing and which need layout.
- Only changed props are sent to core views.

### One update, end to end

A tap that changes one label's text, with the Loom JS renderer:

```tsx
<Pressable onPress={() => setLiked(true)}>
  <Text>{liked ? 'Liked' : 'Like'}</Text>
</Pressable>
```

```text
JS        setLiked(true) → React renders the component, diffs, commits
          host config: commitTextUpdate → the commit buffer gets one op
            TEXT  tag=42  side[0]="Liked"
          one loomCommit(buffer) per commit
C++       LoomRenderer: set text on node 42 → re-measure the paragraph → layout from there
          emit: update props of view 42 (and new frames for anything whose layout moved)
Main      applier: one applyBatch call
```

With a [signal](/architecture/signals) instead of `useState`, the first line has no React render: the
binding writes the same `TEXT` op straight away.

## Threads

| Thread | Work |
|---|---|
| Main | Applies batches, runs input, draws frames. In main-thread mode it also runs JavaScript |
| JS | Loads the bundle and runs React (unless `loom.js` is `main`); hydrates a replayed tree |
| Worker | Reconciles, lays out and measures commits; runs the snapshot replay job |
| Background | Reads and parses a snapshot; warms the Android text stack at startup |

How JavaScript is scheduled depends on the mode ([Choosing a mode](/guide/start/modes)):
- **Main-thread mode** runs JavaScript on the main thread (Android's main looper). Taps reach JavaScript during input
  handling, `requestAnimationFrame` callbacks run before the frame's traversal, and non-urgent React
  work yields to frames.
- **Background mode** runs JavaScript on React Native's JS thread. Events reach it without waiting
  for the next frame. Results are posted to the main thread as asynchronous messages, so a pending
  frame can't hold them back.

## Where each feature plugs in

| Feature | Where it acts | Page |
|---|---|---|
| Loom JS renderer | Replaces the host-call boundary (step 1) with one buffer per commit | [JS renderer](/architecture/js-renderer), [JS events](/architecture/js-events) |
| Loom state | Writes ops for bound props and text directly, with no React render; native signals skip the JS commit too | [Signals](/architecture/signals) |
| First-screen snapshots | Replays a saved tree into `LoomRenderer` before JavaScript loads; React adopts it later | [Snapshots](/architecture/snapshots) |
| LoomList | Binds recycled cells to items on the worker from compiled binding programs | [LoomList](/architecture/lists) |
| `paint` and `warp` | Compiles a draw list to a float frame that each platform rasterizes; warps a view and its children with a shader, or a mesh for `warp.curl` | [Paint and warp](/architecture/paint) |
| Native values and sticky views | Evaluates expressions over UI-thread sources and writes paint each frame | [Native sources](/architecture/native-sources) |
| `transition` and `<ViewTransition>` | Rewrites mount batches to the value on screen and animates on one display link | [Transitions](/architecture/transitions) |
| State keys, `when`, style math | Overrides React's keys through the node's query; resolves lengths before Yoga | [State and conditional styles](/architecture/styles) |
| Performance reporter | Attributes UI-thread time to phases; records long frames and launch marks | [Frame monitoring](/architecture/performance) |
| Asynchronous text | Draws paragraph text on a background queue (iOS) or records it on a background thread (Android) and swaps it in when ready | [Text](/architecture/text) |
| Libraries | Fabric's C++ contracts, presented on Loom's tree, or the native API in `<react/loom/Loom.h>` | [Supporting Loom in your library](/guide/compatibility/supporting-loom) |

## Startup

- **The binding exists from the start.** It is created together with the scheduler and holds early
  batches until the surface root attaches, so native surface hooks always find it.
- **Startup code is compiled ahead of time on Android.** A baseline profile for React Native's
  classes ships inside ReactAndroid, so store installs compile the startup path ahead of time. The
  platform text stack is warmed on a background thread.
- **Views are created while layout runs.** Large first commits send their view creates to the UI
  thread before layout finishes ([`earlyCreate`](/reference/configuration#earlycreate)).
- **A snapshot is read before JavaScript.** It is read and parsed when the surface starts (on
  Android, before the runtime exists). On iOS it is replayed in time-boxed slices on the main
  thread, so JavaScript starts while the replay is mounted.

## How Loom changes React Native's source

Loom ships React Native's own source with a list of overridden files, not a fork that drifts.
[Overrides model](/architecture/overrides) explains how, and
[Maintaining Loom](/architecture/maintaining) how an upgrade is done.
