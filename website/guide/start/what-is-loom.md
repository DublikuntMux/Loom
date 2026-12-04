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
