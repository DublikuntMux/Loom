# Finding main-thread jank

Debug builds watch the main thread on iOS and Android and tell you what made the app miss frames.
Both platforms run the same reporter and print the same reports to the console (and LogBox):

```
[Loom] Main thread blocked 181 ms (debug build; release is usually several times faster) by a
React render/commit: 181 ms JS, 0 ms microtasks, 0 ms rendering. If it is anywhere near this
long in release it will drop frames; split the work or move it off the main thread.
  JS (sampled while blocked):
    38% flushMutationEffects (ReactFabric-dev.js:15703:4)
    10% completeWork (ReactFabric-dev.js:13399:5)
```

It reports three kinds of block:

- **A slow JavaScript task**, when JavaScript runs on the main thread
  ([Choosing a mode](/guide/start/modes)). The report names the cause: an event handler, a timer or
  animation-frame callback (with where it was scheduled), or a React render. It includes JavaScript
  stacks sampled while the task ran, mapped to your source through Metro, and native stacks for
  native work (Java frames on Android, native symbols on iOS).
- **A long frame**, in either mode. The report splits the frame's main-thread time between
  JavaScript, Loom's native commit, view mounting, snapshot replay and other work (your native code
  and the platform's views and drawing).
- **A slow view apply**, in either mode: one batch of native view updates that took longer than the
  budget.

Slow JavaScript tasks also show up as `longtask` entries in React Native DevTools. At most one
report is printed per second; the next one says how many were left out.

## Settings

The reporter exists only in debug builds; release builds contain none of its code. Its two
settings are `jankReporter` (on by default) and `jankBudgetMs` (50 by default). Set them from
JavaScript while the app runs:

```ts
import {Loom} from 'react-native-loom';

Loom.jankBudgetMs = 100; // report blocks longer than 100 ms
Loom.jankReporter = false; // turn it off
```

or for a launch: `adb shell setprop debug.loom.jank_budget_ms 100` and `debug.loom.jank 0` on
Android, and the `jankBudgetMs` and `jankReporter` keys of the `Loom` dictionary in `Info.plist` on
iOS ([Settings](/reference/settings)).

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
