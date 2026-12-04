# Performance reporter

Time to interactive, janky frames and a JavaScript profile, measured in the build your users run
(release included) and shown inside the app.

```tsx
// index.js, before AppRegistry.registerComponent
import {LoomPerformance} from 'react-native-loom';

if (internalBuild) {
  LoomPerformance.enableReporter();
}
```

Like LogBox, nothing else is needed: once the app has drawn its first frame a small bar floats over
it with the time to interactive and the long frames so far.

- Drag it anywhere. It cannot be dismissed (a release build has no other way back to it), but the
  **–** button shrinks it to a small round button showing TTI in seconds; a dot appears on it when
  frames run long.
- Tap the bar or the button for the report: **Targets**, **Launch**, **Jank** and **Profiler**.
  Closing it starts a new session.

| Tab      | What it shows                                                                                                                           |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Targets  | What to fix first, ranked by the time it costs: a slow TTI, the longest launch step, hot JavaScript functions, long frames, slow commits |
| Launch   | TTI and the launch waterfall: `js_runtime_ready`, `first_commit`, `first_mount`, snapshot marks and your own marks, from process start   |
| Jank     | Frames longer than the budget split by phase (JavaScript, commit, mount, replay, other), and commits longer than a frame                |
| Profiler | JavaScript self and total time per function from Hermes's sampling profiler, and a `.cpuprofile` to share and open in Chrome DevTools  |

## Time to interactive

TTI is the `ready` mark when the app sets one, otherwise the first frame drawn with the reporter:

```tsx
useEffect(() => {
  if (feed.loaded) {
    LoomPerformance.markReady(); // the first screen's data is on screen
  }
}, [feed.loaded]);

LoomPerformance.mark('auth_restored'); // any launch point, shown in the waterfall
```

## Without the UI

The same session runs without the reporter, for your own analytics:

```tsx
LoomPerformance.startProfiling({sampleHz: 1000, budgetMs: 32});
// ... later
const report = LoomPerformance.report(); // {launch, frames, commits, js, targets, cpuProfile}
```

## Cost

Off unless enabled: nothing is rendered, sampled or recorded. While a session runs, Hermes samples
the JavaScript thread (1000 times a second by default; lower `sampleHz` on low-end phones), the
display link runs to time frames, and each commit records two timestamps.

It needs the Loom JS renderer, on iOS and Android. Functions show file and line when the bundle
keeps them; release bundles show names only.
