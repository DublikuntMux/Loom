<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/loom-icon-dark.svg">
  <img src="brand/loom-icon-light.svg" alt="Loom" width="120" height="120">
</picture>

# Loom

**A faster renderer for React Native**

<a href="website/guide/start/what-is-loom.md">Documentation</a> ·
<a href="website/guide/start/getting-started.md">Getting started</a> ·
<a href="website/guide/compatibility/libraries.md">Supported libraries</a> ·
<a href="website/benchmarks.md">Benchmarks</a>

</div>

<!-- The documentation links point at the docs sources in this repository. They move to the docs site URL once it is deployed. -->

## Overview

Loom replaces Fabric's renderer with its own: a retained node tree, layout on a worker thread, and one batch of typed view operations per commit. JavaScript runs on the main thread, like a native app, or on its own thread, chosen by a build switch. React code, components and libraries work unchanged.

Loom is not a fork. It is a package of overrides applied to the unmodified `react-native` from npm.

## Highlights

- **Updates in the same frame.** With JavaScript on the main thread, a tap reaches your handler during Android's input handling and the result is drawn in the frame a native app would draw it in.
- **Your libraries, unchanged.** Loom presents Fabric's C++ contracts on its own tree, so libraries work without changes, Reanimated's layout animations and shared element transitions included.
- **Your choice of thread.** JavaScript on the main thread, or on its own thread so heavy JavaScript never blocks a frame.
- **Native values.** Touch, scroll, gesture and clock values drive styles, layout lengths and transforms (3D tilt included) on the UI thread, with no JavaScript per frame.
- **`paint`.** Draw shapes, paths, gradients, text and images in a view from a small program, animated natively and shared between views.
- **`warp`.** Bend a view and its children on the GPU: ripple, wave, pinch, and `warp.curl` to peel a view back like a sticker.
- **`LoomList`.** Lists whose rows are recycled and filled in native code, so scrolling runs no JavaScript.
- **State and signals.** Native state that updates views without re-rendering components.
- **Faster startup.** Work starts at process start and what the first frame does not need is deferred.
- **Debug-time jank reports.** Debug builds report main-thread blocks longer than 50 ms, with the cause and sampled JavaScript stacks mapped to your source.
- **Not a fork.** Hash-tracked overrides on top of stock `react-native`; taking a React Native release is a version bump plus `loom upgrade`.

Features beyond the renderer are opt-in: an app that does not use them pays nothing for them. [Benchmarks](website/benchmarks.md) compare Loom with Fabric.

## Install

```sh
npm install react-native-loom
```

See [Getting started](website/guide/start/getting-started.md) for the Android, iOS, Metro and Jest setup.

Loom tracks React Native releases and supports React Native 0.87 and newer.

## Status

Pre-release. Android and iOS are supported, and the documentation covers every feature above.

## License

MIT, see [LICENSE](LICENSE). Files under `packages/react-native-loom/src/` are derived from React Native (MIT, Meta Platforms, Inc. and affiliates).

Loom is not affiliated with Meta. React Native is a trademark of Meta Platforms, Inc.

<!-- Repository: https://github.com/streetwriters/Loom -->
