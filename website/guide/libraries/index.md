---
aside: false
---

# Supporting Loom in your library

Most libraries work on Loom unchanged, with nothing to do. These pages are for the ones that want more: a component
library whose trees should fold, or native code that reaches into the renderer and wants Loom's speed instead of the
compatibility layer.

<LoomDiagram name="libpaths" />

## Find your case

**Your library is built from React Native's components, or uses React Native's public native API** (a native view, a
TurboModule). Nothing to do: it renders and runs as it does on Fabric. [Supported libraries](/guide/compatibility/libraries)
lists the ones checked on every release.

**Your library exports its own `View` or `Text`** (a style library, a theme, a design system). It works as it is, and
the trees that use it render unfolded. Add one function, `loomHost`, and they fold too:
[Wrapping View and Text](/guide/libraries/wrapping-view-text).

**Your native code reaches into the renderer**: it animates props from C++, reads layout, or reacts to a commit. Fabric's
C++ contracts keep working on Loom ([What keeps working](/guide/libraries/fallback)), and Loom's C++ API does the same
work faster, from the same codebase as your Fabric path:

1. [How Loom differs from Fabric](/guide/libraries/how-loom-works): the model, in one page.
2. [Detect Loom and build](/guide/libraries/setup): the `#if LOOM_RENDERER` split and the build setup.
3. [Reading and writing nodes](/guide/libraries/nodes): the API, and the three ways to write a prop.
4. [Typed props](/guide/libraries/typed-props), [Animating from C++](/guide/libraries/animating) and
   [Native values](/guide/libraries/native-values), for what your library does.
5. [Threads](/guide/libraries/threads), [Testing and versioning](/guide/libraries/testing).

## The example library

`examples/loom-example-library` is a small library that supports both renderers on Android and iOS from one C++ file.
It is linked into `apps/loom-test-app` (the `example` screen) and into `apps/loom-bench-app`, whose `anim-loom-api`
screen runs its animation driver. One C++ TurboModule, `LoomExample`, has six methods, used across these pages:

- `renderer()`: which renderer answered, `'loom'` or `'fabric'`
- `measure(tag)`: the node's frame in its surface, from the renderer's layout
- `setOpacity(tag, opacity)`: write a prop of a node from native code
- `frames()`: how many frames (Loom) or mounts (Fabric) the renderer reported
- `animate(tags)`: animate views from C++ every frame, with no JavaScript
- `stopAnimating()`: stop that animation

## The API is still settling

Loom's API for libraries is versioned (`LOOM_API_VERSION` in C++, see [Testing and versioning](/guide/libraries/testing)),
and parts of it are new: `loomHost` may change before it is stable. These pages say so when something changes.
