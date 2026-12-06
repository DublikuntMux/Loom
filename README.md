<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/loom-icon-dark.svg">
  <img src="brand/loom-icon-light.svg" alt="Loom" width="120" height="120">
</picture>

# Loom

**The renderer React Native should have shipped with.**

<a href="website/guide/start/what-is-loom.md">Documentation</a> ·
<a href="website/guide/start/getting-started.md">Getting started</a> ·
<a href="website/guide/compatibility/libraries.md">Supported libraries</a> ·
<a href="website/benchmarks.md">Benchmarks</a>

</div>

<!-- The documentation links point at the docs sources in this repository. They move to the docs site URL once it is deployed. -->

Loom is a drop-in replacement for Fabric, React Native's renderer. Your app and its libraries run as they are, with less work in every commit.

## Same API

Nothing in your code changes. Components, libraries and Reanimated work unchanged, because Loom presents Fabric's C++ contracts on its own node tree. It is not a fork: Loom is a package of hash-tracked overrides applied to the unmodified `react-native` from npm, so taking a React Native release is a version bump plus `loom upgrade`. A build switch turns it off and gives you stock React Native back.

## Faster

On a low-end Android phone (Infinix X6516, 1.9 GB RAM), Release builds, JavaScript on its own thread, against stock React Native:

- A 300-cell re-render takes 66.9 ms instead of 209.5 ms (3.1x faster), with 45% less CPU.
- The first content appears 30% sooner (509 ms instead of 724 ms).
- Scrolling while JavaScript is busy janks 0.3% of frames instead of 8.2%.

On an iPhone XS Max, updating the text of 300 cells takes 16.8 ms instead of 34.1 ms, and a 1000-cell update lands in 62 ms instead of 80 ms.

JavaScript can also run on the main thread, which draws a tap's result in the frame a native app would, with smaller gains on a low-end phone. See the [benchmarks](website/benchmarks.md) for every scenario, device and thread mode.

## Install

```sh
npm install react-native-loom
```

See [Getting started](website/guide/start/getting-started.md) for the Android, iOS, Metro and Jest setup. Loom tracks React Native releases and supports React Native 0.87 and newer.

## Status

Alpha. Android and iOS are supported.

## License

MIT, see [LICENSE](LICENSE). Files under `packages/react-native-loom/src/` are derived from React Native (MIT, Meta Platforms, Inc. and affiliates).

Loom is not affiliated with Meta. React Native is a trademark of Meta Platforms, Inc.

<!-- Repository: https://github.com/streetwriters/Loom -->
