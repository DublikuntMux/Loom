# Finding main-thread jank

In main-thread mode, anything that blocks the main thread for longer than a frame delays
drawing. Android debug builds watch for it and tell you what happened. On iOS, use
[`LoomPerformance`](#in-release-builds) and its in-app reporter, which record long frames on both
platforms.

```
[Loom] Main thread blocked 181 ms (debug build; release is usually several times faster) by a
React render/commit: 181 ms JS, 0 ms microtasks, 0 ms rendering. If it is anywhere near this
long in release it will drop frames; split the work or move it off the main thread.
  JS (sampled while blocked):
    38% flushMutationEffects (ReactFabric-dev.js:15703:4)
    10% completeWork (ReactFabric-dev.js:13399:5)
```

What you get:

- The cause: an event handler, a timer or animation-frame callback (with where it was
  scheduled), a React render, or native work such as applying views.
- JavaScript stacks sampled while the work was running, mapped to your source through Metro.
- Java stacks for native work.
- The same blocks as `longtask` entries in React Native DevTools.

## Settings

The reporter exists only in debug builds; release builds contain none of its code.

```sh
adb shell setprop debug.loom.jank_budget_ms 100   # report blocks longer than 100 ms (default 50)
adb shell setprop debug.loom.jank 0               # turn it off
```

The default budget is 50 ms rather than one frame because debug builds run JavaScript and
native code several times slower than release.

## In release builds

`LoomPerformance` records long frames in any build, release included. It's off until you start it,
and then costs one display-link callback per frame.

```tsx
import {LoomPerformance} from 'react-native-loom';

LoomPerformance.start({budgetMs: 32}); // record frames longer than 32 ms

// Later, for example when the app goes to the background:
const {frames, dropped} = LoomPerformance.takeLongFrames();
// [{at: 5120, duration: 141, phases: {javascript: 118, commit: 9, mount: 6, replay: 0, other: 8}}]

LoomPerformance.launchTimings();
// {first_commit: 123.5, first_mount: 127.0} — ms since the process started
```

- `phases` splits the frame's main-thread time between JavaScript tasks, Loom's commit, mounting,
  snapshot replay, and `other` (your native code and the platform).
- Up to 64 frames are kept until you take them; `dropped` counts the older ones that were lost.
- With snapshots, `launchTimings` also has `snapshot_replay_begin`, `snapshot_replay_end`,
  `snapshot_first_frame` and `snapshot_hydrate_end`.
- Send these to your own analytics to see what users see.

It works on iOS and Android. The [performance reporter](/guide/tools/performance-reporter) shows the same frames in the app.
