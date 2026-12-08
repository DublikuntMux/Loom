---
aside: false
---

# How Loom differs from Fabric

Loom keeps React Native's JavaScript API and replaces the renderer underneath. For a library that only renders React
Native components, nothing changes. For native code that reaches into the renderer, four things work differently.

<LoomDiagram name="sits" />

## Nodes are kept, not cloned

Fabric builds a new immutable shadow tree for every change: to change one prop you clone the node and its ancestors and
commit the new tree. Loom keeps one tree whose nodes are updated in place. Each node has a number, its `Tag`, and a
library that holds a tag writes a prop to that node directly.

<LoomDiagram name="libmodel" />

::: tip Think of a shared notebook
Fabric hands you a photocopy of the page for every change: you edit the copy and hand it back. Loom has one notebook,
and each line has a number (the `Tag`), so you write on the line directly.
:::

## The four concepts

**Surface.** One root, which owns a node tree, a Yoga tree and a queue of frames to mount. Fabric's equivalent is a
`ShadowTree` with its `SurfaceHandler`.

**Node.** Retained and mutable, identified by `Tag`. Its props are one merged dictionary. In Fabric a node is a new
immutable `ShadowNode` per commit.

**Frame.** A surface's layout result, applied to the native views as one batch on the UI thread. In Fabric it is a
`MountingTransaction`.

**Prop write.** A write to the node by `Tag`; layout runs only when the prop affects layout. In Fabric it is a clone and
a commit.

## Reads are explicit about time

Because the tree is shared and a commit may be in flight, a read says which moment it wants:

- `latest()` never blocks. It answers from the latest computed commit, like reading over someone's shoulder: instant,
  but it may miss the sentence being written. Use it on the UI thread.
- `synced()` first waits until every commit submitted before the call is applied, like waiting for the pen to go down,
  so JavaScript reads its own writes.

[Reading and writing nodes](/guide/libraries/nodes) has the details.

## Fabric's contracts still work

Loom presents Fabric's C++ contracts on its own tree, so a library written for Fabric links, loads and works:
[What keeps working](/guide/libraries/fallback). The Loom API is how a library gets Loom's behavior and speed.
