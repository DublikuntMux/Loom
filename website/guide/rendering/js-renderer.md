---
aside: false
---

# Why a new JS renderer

React itself doesn't know about native views. A small piece of code called the *renderer* sits
between React and the platform. React tells it what changed, and it tells the platform. React
Native's renderer is called ReactFabric. Loom replaces it with its own. This page explains why,
and what you get from the change. Read it if you are deciding whether to turn the Loom JS renderer
on.

## Where the time goes in a React Native update

Every React update has two halves: React working out what changed, and the renderer applying it.
On a fast phone the second half is easy to ignore. On a low-end Android phone it is often the
bigger one.

ReactFabric was designed for an immutable shadow tree that lives in C++. That design shapes its
JavaScript side:

- **It calls native while React is still rendering.** Each host element React creates or updates
  becomes a call into C++ to create or clone a shadow node. A screen of a few hundred views means a
  few hundred crossings before anything is committed.
- **It clones what it changes.** An update clones the changed node and every node above it, and
  native then diffs the old tree against the new one to find what to apply.
- **It builds an object for every changed element.** Props are compared in JavaScript, and the
  result is a fresh payload object per element, which native then reads key by key.
- **It renders two fibers for each `View` and `Text`.** The component you import wraps the native
  component, so React does twice the reconciliation work for the most common elements.

None of this is wrong; it is the cost of the design. It just isn't the cheapest way to tell native
"these three props changed".

::: tip Think of building a house
ReactFabric is like a foreman who phones the supplier for every brick as soon as he thinks of it,
and phones again whenever he changes his mind. The Loom JS renderer writes the whole order on one
sheet and sends it once the plan is final, as one parcel.

Each phone call is cheap, but a screen makes hundreds of them. On a slow phone, the calls cost more
than the bricks.
:::

Here is roughly what crosses to native for one small update, a list row whose title changed:

```text
ReactFabric                                   Loom JS renderer
─────────────────────────────────────────     ─────────────────────────────────────────
render:  cloneNodeWithNewProps(text, {…})     render:  (nothing crosses to native)
         cloneNode(row)          ← parent
         cloneNode(list)         ← grandparent
         … one clone per ancestor
commit:  completeRoot(root, children)         commit:  loomCommit(buffer)
native:  diff the old tree against the new    native:  TEXT tag=84 "New title"
```

<LoomDiagram name="fabricvsloom" />

## What the Loom JS renderer does instead

Loom's native side keeps one mutable tree, so its JavaScript side can be much simpler:

- **Nothing crosses to native while React renders.** Instances are plain JavaScript objects until
  the commit.
- **The whole commit goes in one call.** Created views, changed props, text and tree edits are
  written as numbers into one buffer, and native reads it in a single pass.
- **JavaScript compares only what it already has.** Both prop objects are in JavaScript, so the
  renderer compares them there and writes only the keys that changed. No payload object is built
  and nothing is cloned.
- **Native merges styles.** Style layers arrive as they are, and C++ merges them and compares the
  result with what is on screen, using typed values instead of JavaScript objects.
- **`View` and `Text` cost one fiber.** The wrapper component disappears from the tree, and with
  [folding](/guide/rendering/folding) a whole tree of host elements can become a single fiber.

What you get is less JavaScript time per update, less garbage, and fewer frames lost while React
is busy. It matters most where JavaScript is the bottleneck: low-end Android phones, large lists,
and screens that update often. [Benchmarks](/benchmarks) has the measured results.

## What it also enables

Several Loom features are built on this renderer and are not available without it:

- [Loom state](/guide/state/): signals and stores that update a view without rendering a
  component.
- [Folding](/guide/rendering/folding): host trees compiled into one fiber.
- [LoomList](/guide/lists/): a list that scrolls without running JavaScript.
- [First-screen snapshots](/guide/startup/): the first screen drawn before JavaScript has loaded.

## What you give up

Very little. Your app, React Native's components and the libraries Loom supports run unchanged;
[What stays the same](/guide/rendering/what-stays-the-same) covers what that includes. A short list of behaviors
differs on purpose; [Differences from Fabric](/guide/rendering/differences) lists all of them.

The renderer is in alpha. It is pinned to React 19.3, and both renderers ship in every build so you
can switch back with a setting. See [Alpha limitations](/guide/start/limitations).

## Next

- [Turning it on](/guide/rendering/setup)
- [What stays the same](/guide/rendering/what-stays-the-same)
- [Folding](/guide/rendering/folding)
- [Differences from Fabric](/guide/rendering/differences)
- [How it works](/architecture/js-renderer), for contributors
