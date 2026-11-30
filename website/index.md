---
layout: home

hero:
  name: Loom
  text: A faster renderer for React Native
  tagline: Loom replaces Fabric with a leaner renderer that weaves React straight into native views. Instant updates, your libraries unchanged, and JavaScript on the thread you choose.
  image:
    src: /logo.svg
    alt: Loom
  actions:
    - theme: brand
      text: Get started
      link: /guide/getting-started
    - theme: alt
      text: What is Loom?
      link: /guide/what-is-loom

features:
  - title: Updates in the same frame
    details: With JavaScript on the main thread, a tap reaches your handler during Android's input handling and the result is drawn in the frame a native app would draw it in. A setState is as fast as setNativeProps.
  - title: Your libraries, unchanged
    details: Loom presents Fabric's C++ contracts on its own tree, so libraries work without changes, Reanimated's layout animations and shared element transitions included.
    link: /guide/compatibility
  - title: Your choice of thread
    details: Run JavaScript on the main thread like a native app, or on its own thread so heavy JavaScript never blocks a frame. One setting, one build.
  - title: Faster startup
    details: Ships a baseline profile for React Native's own code, cutting time to first content by about 70 ms on a mid-range Android phone. Optional first-screen snapshots draw the last screen before JavaScript has loaded.
    link: /guide/snapshots/
  - title: Loom's own JS renderer
    details: Run React on a renderer built for Loom. Nothing crosses to native while React renders, and each commit reaches native in one call instead of one call per element.
    link: /guide/js-renderer/
  - title: Loom state
    details: Signals and stores you read like plain values. A value shown in a view updates that view without rendering anything; a value a component's logic reads renders only that component. Global state needs no library.
    link: /guide/signals/
  - title: LoomList
    details: A list whose rows are recycled and bound to items in native code, so scrolling runs no JavaScript, with per-item state, grids, sections, sticky rows and drag to reorder.
    link: /guide/loomlist/
  - title: Debug-time jank reports
    details: Debug builds tell you when something blocks the main thread, what it was, and where, with sampled JavaScript stacks mapped to your source.
  - title: Out of tree
    details: Loom layers hash-tracked overrides on the unmodified react-native from npm. Upgrading React Native is a version bump and a 3-way merge, not a fork rebase.
---
