---
aside: false
---

# What is Loom?

**Loom** is a renderer for React Native. It replaces **Fabric**'s shadow tree and mounting
pipeline with its own retained node tree, Yoga layout and mount batches, and it lets JavaScript
run on the main thread or on its own thread. React code, components and libraries are
unchanged.

Loom is not a fork. It is a package of overrides applied to the unmodified `react-native` from
npm, so it tracks React Native releases. It supports React Native 0.87 and newer.

## Where Loom sits

<LoomDiagram name="sits" />

A build switch chooses the renderer. With Loom switched off, the build is stock React Native.

## What Loom replaces and what it keeps

Loom replaces the part of React Native between React's commit and the native views:

- **The node tree.** Fabric keeps an immutable shadow tree and clones the changed nodes on every
  commit. Loom keeps one retained, mutable tree and updates the changed nodes in place.
- **Layout.** Both use Yoga. Loom lays out only the nodes that changed, on a worker thread, or on the
  committing thread when a commit is small.
- **From commit to views.** Fabric diffs the old and new trees into mutations. Loom emits one batch of
  typed view operations per commit.
- **The JavaScript thread.** Fabric runs JavaScript on its own thread. Loom runs it there or on the
  main thread.

Everything else stays: React and its host-function interface, Hermes, Yoga, `TextLayoutManager`, the
event dispatcher, the runtime scheduler, and the view managers and generated components that libraries
ship. That is why libraries work unchanged. Those that reach into Fabric's C++ contracts (shadow nodes,
state, commit hooks) are served by a compatibility layer that emulates those contracts.

## Why Fabric keeps an immutable tree, and what Loom does instead

Fabric's shadow tree is immutable. React Native's documentation gives the reason as thread safety:
React commits, layout and native state updates can run on different threads, and an immutable tree
lets them do so without sharing a mutable structure.

- **An update builds a new tree.** Fabric clones the changed node and every ancestor up to the root,
  shares the nodes that did not change, and lays out the new tree.
- **Threads work on their own copies, and one commit wins.** Several threads can build and lay out
  their own copy at the same time. A commit is published only if no other commit was published since it
  started. One that lost is built again from the newer tree, so its work is repeated.
- **Mounting is a diff.** Fabric compares the previous tree with the new one to find what to mount.
- **The cost is paid on every update.** Clones along the path to the root, the layout of the copy, a
  diff and extra memory. The repeated work comes on top, only when two commits collide.

Loom is thread safe too, by a different route. It keeps one mutable tree and computes one commit at a
time. A commit updates the nodes that changed, lays out what needs it and hands the UI thread one batch
of view operations. Other threads read the tree between commits, so none of them sees a half-updated
tree, and the UI thread never waits for the worker. There are no ancestor clones, no diff, and no
commit is ever built twice.

The trade-off is small. Loom does not compute two commits at once, and a thread that needs the tree
can wait for the one commit being computed, because there is no earlier version to read instead. For an
app this mostly does not matter.

What does change is anything built on having both trees. Reanimated's layout animations work on
Fabric by rewriting its mount transactions, so Loom gives them an adapter
([Reanimated](/guide/motion/reanimated)). Libraries that reach into Fabric's shadow nodes, state or
commit hooks go through the compatibility layer described above, and are the ones to test in your own
app. [Differences from Fabric](/guide/rendering/differences) lists every deliberate difference.

## How a frame is woven

Both renderers start from the same thing: React calling the renderer's host functions
(`createNode`, `cloneNode…`, `appendChild`, `completeRoot`) as it commits. What happens next
differs.

<LoomDiagram name="pipeline" />

- **Fabric** clones the changed nodes and their ancestors, lays out the new tree, then diffs it
  against the previous one to find out what to mount.
- **Loom** updates only the nodes React changed, lays them out, and emits the view operations
  directly, so there is no clone-and-diff step. Only the props that changed reach the platform views,
  applied in one call per commit.

## Where JavaScript runs

Loom runs JavaScript on the **main thread**, like a native app, or on its **own thread**, as React
Native does by default. On the main thread, a tap is handled and drawn in the next frame. On its own
thread, heavy JavaScript never blocks a frame, and the JS thread runs only your JavaScript and React.
In both, a worker thread does layout, text measuring and diffing.

<LoomDiagram name="jsmain" />
