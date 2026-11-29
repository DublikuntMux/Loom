# Architecture overview

## From React to pixels

1. **React** renders and calls the renderer's host functions (`createNode`, `cloneNode…`,
   `appendChild`, `completeRoot`). Loom answers them with `LoomBinding` instead of Fabric's
   `UIManagerBinding`.
2. **LoomRenderer** keeps a mutable node tree. A commit reconciles the changed nodes, runs Yoga
   layout and text measurement, and produces one batch of view operations.
3. **The worker** (always part of the Loom renderer) does step 2 on its own thread. Small commits skip the
   worker and run inline, where handing off would cost more than the work.
4. **The view applier** applies the batch on the main thread in one call: create, update props,
   insert, remove, layout. On Android, props cross from C++ to Java packed into an int array,
   not as a map per view. Each view's `finalizeUpdates` runs once per commit, after all of its
   updates, as in Fabric.

Commits cost what changed: React's prop and text updates patch their nodes in place (no ancestor
clones), the tree tracks which nodes need preparing and layout, and only changed props are sent
to core views.

## Scheduling

- **Main-thread mode** runs JavaScript on Android's main looper. Discrete events (taps) are
  delivered to JavaScript during input handling; `requestAnimationFrame` callbacks run before the
  frame's traversal; non-urgent React work yields to frames.
- **Background mode** runs JavaScript on React Native's JS thread; events reach it without
  waiting for the next frame, and results are posted to the main thread as asynchronous
  messages so a pending frame cannot hold them back.

## Loom's JS renderer

React reaches the native renderer through a JavaScript renderer. By default that is React Native's
`ReactFabric`, patched for Loom. With `jsRenderer` on, React runs on Loom's own renderer instead,
built on `react-reconciler` with its own host config. It writes each commit as a compact buffer of
definitions and operations that the binding reads, instead of calling a host function per node. The
native renderer is the same in both cases. See [Loom's JS renderer](/architecture/js-renderer) and
[JS events](/architecture/js-events).

## Signals

A signal is a value that a host prop or a text child can bind to, so changing it updates the native
node without a React render. The signal table is native; JavaScript reads and writes it through JSI.
See [Signals](/architecture/signals).

## First-screen snapshots

With `snapshot` on, Loom stores a pruned copy of the native tree after a screen is ready. On the next
launch of the same route the host starts a replay when the native surface starts, before JavaScript
has loaded, so the first frame is drawn from the snapshot. When JavaScript renders the same screen,
React adopts the replayed nodes (hydration, through Suspense boundaries for `LoomShell` regions)
instead of creating them again. See [Snapshots](/architecture/snapshots).

## Text on iOS

Paragraph text that changes inside a box of the same size is rasterized on a background queue
and swapped in when ready; see [Asynchronous text on iOS](/guide/async-text). Laid-out text is
cached and handed from measuring to drawing, so a paragraph is not laid out twice.

## Startup

- The binding is created together with the scheduler and holds early batches until the surface root
  attaches, so native surface hooks always find it.
- Android: a baseline profile for React Native's classes ships inside ReactAndroid, so store installs
  compile the startup path ahead of time. The platform text stack is warmed on a background thread.
- Large first commits send their view creates to the UI thread while layout runs
  ([`earlyCreate`](/reference/configuration#earlycreate)).
- With snapshots, the snapshot is read and parsed when the surface starts (Android: before the
  runtime exists) and replayed in time-boxed slices on the main thread (iOS), so JavaScript starts
  while the replay is mounted. Measured results are in [Benchmarks](/benchmarks#snapshots-first-launch).

## Threads at startup

| Thread                                       | Work                                                                       |
| -------------------------------------------- | -------------------------------------------------------------------------- |
| Main                                         | Applies batches, mounts the replayed tree, draws the first frame           |
| Worker                                       | Layout, text measuring and diffing of commits, and the snapshot replay job |
| JS (own thread, or main with `loom.js=main`) | Loads the bundle and runs React; hydrates a replayed tree                  |
| Background                                   | Snapshot read and parse, Android text warm-up                              |

## Libraries

Libraries reach Loom through React Native's Fabric C++ contracts, which Loom presents on its own
tree, or through the native API in `<react/loom/Loom.h>`. See
[Supporting Loom in your library](/guide/supporting-loom).
