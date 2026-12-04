---
aside: false
---

# Alpha limitations

This page collects what Loom does not support in the alpha, so you can check it before you adopt a
feature. Each item links to the page that explains it.

## Platforms and tooling

- **React version.** Each Loom release line uses the React version of its React Native minor, with
  the matching `react-reconciler`. The peer dependency enforces it, so upgrading React on its own
  needs a Loom release for that React version. See
  [versions](/guide/start/getting-started#loom-and-react-native-versions).
- **Compile-time options.** `parallelText`, `inlineCommits` and `asyncMeasure` exist only when you
  build Loom with them. See [Configuration](/reference/configuration#compile-time-options).

## Threads and text

- Text that changes size, selectable text, clickable text and text with spans that draw themselves
  draw on the main thread; on Android, asynchronous text needs Android 10 (API 29). See
  [Asynchronous text](/guide/rendering/async-text).
- Background mode can show stale or blank content when your JavaScript is slower than a frame (much
  less often than stock React Native, since layout and diffing run on Loom's worker); main-thread
  mode drops frames instead. See [Choosing a mode](/guide/start/modes).
- Urgent updates (event handlers, `setState` outside a transition, `flushSync`) are never split. See
  [Large updates and transitions](/guide/rendering/large-updates).
- The automatic main-thread jank warnings exist only in Android debug builds. On iOS, use the
  [performance reporter](/guide/tools/performance-reporter): its Jank tab records long frames on both
  platforms, in any build. See [Finding main-thread jank](/guide/tools/jank-reporter).
- `loom.js` is fixed at build time; nothing in a running app changes it. See
  [Configuration](/reference/configuration).

## Libraries

- A library outside the [verified list](/guide/compatibility/libraries) is expected to work if it uses only
  React Native's public interfaces; it is not tested.
- Reanimated layout animations need the adapter Loom builds, and another Reanimated version than the
  verified ones mounts layout animations without animating. Shared element transitions need
  Reanimated's static flag. See [Reanimated](/guide/motion/reanimated).
- `Animated` runs every animation natively, so `addListener` callbacks arrive asynchronously, as
  with React Native's native driver. `__getValue()` reads the current value. See
  [Animated](/guide/motion/animated).

## Loom JS renderer

See [Differences from Fabric](/guide/rendering/differences).

- Portals into another root are not supported; development builds log an error naming both roots.
- A registered style mutated after `StyleSheet.create` is not re-sent in production.
- `concurrentRoot` is ignored: every root is concurrent.

## Loom state

- Reads become bindings only in `View`, `Text` and `LoomShell`, and `TextInput` and `Switch` take a
  signal as `value`. A read passed to any other component renders the component that read it instead
  ([Reading values](/guide/state/reading)).
- Loom state is followed through your app's own source (imports, props, context, hooks). Code in
  `node_modules` gets snapshots; a read the plugin can't follow is a LogBox error in development
  ([The compiler](/guide/state/compiler#when-a-read-is-missed)).
- The index is built when Metro starts: after an edit that makes Loom state reach a new component in
  another file, restart Metro (it tells you when).
- A store sees the changes made through it, not writes to the object it was created from. A list is
  tracked as a whole, not per element, and a store's root must be an object.
- Native signals take values native can represent. A function, a host object or a platform color
  uses the JavaScript binding ([Native updates](/guide/state/native)).
- Native sources drive paint only (opacity, colors, radii, shadows, transforms), not layout keys
  ([Scroll, pan and keyboard values](/guide/motion/native-values)).

## LoomList

- `inverted` can't be combined with sticky rows or `reorderable` (development builds warn); for a
  chat, `alignItemsAtEnd` covers both ([Coming from FlatList](/guide/lists/from-flatlist)).
- Masonry layouts and full-width grid items can't be reordered, and rows can't be dragged between
  lists.
- `registerListAdapter` and `registerListProcessor`, which bind library components in rows, are
  exported but not documented yet.

## First-screen snapshots

See [First-screen snapshots](/guide/startup/).

- Snapshots need the Loom JS renderer; under ReactFabric nothing is captured.
- Only a cold start's first surface replays. A warm start, a second surface and a dev reload are
  normal launches.
- A replayed launch does not capture.
- A tap on the snapshot before React adopts the screen runs once React has it (within 3 seconds); a drag, a long press or a pointer event before then is dropped.
- The snapshot is pruned below the fold; React adds the rest after hydration.
- A prop that JSON cannot carry (a native object, a shared value) is left out of the capture and
  written when React adopts the view. A native component that keeps state outside its props shows
  its initial state until then.
- A bundled snapshot matches only the same OS major version, so bundle one per supported major.
- The store keeps at most 16 files and 4 environments per route.
- A LoomShell's placeholders are static, with one color per region.
- A runtime snapshot is used only for the window size it was captured at (within 1 dp).
- `loom snapshot pull` on Android needs a debuggable build, and `--sizes` is Android only.
- Splash-stage snapshots, recorded motion tracks and build-time rendering of bundled snapshots are
  not supported: a bundled snapshot is captured from a debug build.
