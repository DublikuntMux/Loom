---
outline: [2, 3]
---

# Performance and devtools

```ts
import {LoomPerformance} from 'react-native-loom';

LoomPerformance.enableReporter();
```

Guides: [Performance reporter](/guide/tools/performance-reporter),
[Finding main-thread jank](/guide/tools/jank-reporter).

## LoomPerformance: the reporter

Works in release builds.

### `enableReporter`

The in-app reporter, like LogBox. Once the app is ready, a bar shows time to interactive and long frames.
Drag it, shrink it to a button, or tap it for the report: Targets, Launch, Jank and Profiler. Call it once
before the root component registers. Opt-in.

<p class="api-meta"><code>enableReporter(options?: &#123;sampleHz?, budgetMs?&#125;): void</code></p>

### `markReady`

The app is interactive. The reporter's time to interactive is this mark instead of the first mount.

<p class="api-meta"><code>markReady(): void</code></p>

```ts
useEffect(() => {
  if (feed) LoomPerformance.markReady();
}, [feed]);
```

### `mark`

Records a launch point, in milliseconds since process start. The first call per name wins.

<p class="api-meta"><code>mark(name: string): void</code></p>

## LoomPerformance: profiling

### `startProfiling`

Starts a profiling session in any build. Hermes samples JavaScript at `sampleHz` (default 1000), frames
longer than `budgetMs` are recorded by phase, and commit durations are kept. Returns true when sampling
runs. End it with `report()`.

<p class="api-meta"><code>startProfiling(options?: &#123;sampleHz?: number, budgetMs?: number&#125;): boolean</code></p>

### `isProfiling`

True while a session runs.

<p class="api-meta"><code>isProfiling(): boolean</code></p>

### `report`

Ends the session and returns:

<p class="api-meta"><code>report(): LoomPerformanceReport</code></p>

- `durationMs`: how long it ran.
- `launch`: `{marks, tti}`, each mark `{name, at, gap}`.
- `frames`: `{count, dropped, worstMs, byPhase, list}`; `byPhase` totals `javascript`, `commit`, `mount`,
  `replay` and `other`.
- `commits`: `{count, totalMs, worstMs, slow}`.
- `js`: `{busyMs, sampledMs, self, total}`, the hotspots by self and total time, each
  `{name, source, ms, share}`; `null` when sampling didn't run.
- `targets`: ranked things to fix, each `{ms, severity, title, detail}`.
- `cpuProfile`: the samples as a Chrome DevTools `.cpuprofile` JSON string, or `null`.

## LoomPerformance: frames and counters

### `start`

Starts recording frames longer than `budgetMs` (default 32). Returns false where the platform has no frame monitor.

<p class="api-meta"><code>start(options?: &#123;budgetMs?: number&#125;): boolean</code></p>

### `stop`

Stops recording, dropping frames not yet taken.

<p class="api-meta"><code>stop(): void</code></p>

### `isRunning`

True while recording.

<p class="api-meta"><code>isRunning(): boolean</code></p>

### `takeLongFrames`

The long frames since the last call, oldest first. Each is `{at, duration, phases}` in milliseconds:
`at` is the end of the frame since `start`, and `phases` is the UI thread's time in `javascript`,
`commit`, `mount`, `replay` and `other` (the app's and the platform's). `dropped` counts frames lost past
64 untaken.

<p class="api-meta"><code>takeLongFrames(): &#123;frames: LoomLongFrame[], dropped: number&#125;</code></p>

### `launchTimings`

Milliseconds from process start to each launch point reached: `first_commit`, `first_mount` and, with
snapshots, `snapshot_replay_begin`, `snapshot_replay_end`, `snapshot_first_frame` and
`snapshot_hydrate_end`.

<p class="api-meta"><code>launchTimings(): Record&lt;string, number&gt;</code></p>

### `memoryCounters`

What Loom holds now, counted only when asked: `views` (native views mounted), `pooledViews` (in the
platform's recycle pool, iOS), `nodes` and `textAttributes` (as of the last commit), `snapshotFiles` and
`snapshotBytes`.

<p class="api-meta"><code>memoryCounters(): LoomMemoryCounters</code></p>

## Devtools

Guide: [Debugging Loom state](/guide/state/debugging).

### `LoomDevOverlay`

The in-app devtools, for apps without the React Native DevTools panel: a pill that opens the Signals,
Renders, Snapshots and Renderer tabs. Render it once near the root. `bottom` is the distance from the
bottom edge in points (default 90, which clears a tab bar). In production it renders nothing.

<p class="api-meta"><code>ComponentType&lt;&#123;bottom?: number&#125;&gt;</code> · development builds</p>

### `LoomDevtools`

The development event stream the panel and the overlay read: signal writes, bindings, renders, fold
eligibility, commits and snapshot outcomes. `null` in production and under stock React Native.

<p class="api-meta"><code>LoomDevtoolsApi | null</code></p>

- `subscribe(listener)`: calls `listener` with each event, `{seq, t, type, ...}`. Returns unsubscribe.
- `getEvents()`: the recorded events. `clear()` drops them.
- `setVerbose(verbose)`: keeps the writer's stack with every signal write.
- `listSignals()`: every signal and computed value with its name, value, sources, observers and bindings
  (`{tag, path, mode: 'js' | 'native', reason}`).
- `highlight(tag)`: highlights a bound native view in the React DevTools overlay; false when it can't.
- `nativeSnapshots()`, `deleteSnapshot(route)`, `disableSnapshot(route)`: the native snapshot store.

### `react-native-loom/internals`

The renderer's own modules, for tooling and benchmarks. Not an API for apps: they change with the renderer, without notice. Each is `null` on stock React Native.

<p class="api-meta"><code>LoomSignals</code>, <code>LoomBuffer</code></p>

## Types

- **`LoomPerformanceReport`**: what `report()` returns.
- **`LoomPerformanceHotspot`**: `{name, source, ms, share}`. `source` is `file:line:column`, empty for
  native frames; `share` is the share of JavaScript time, 0 to 1.
- **`LoomLongFrame`**: `{at, duration, phases}`.
- **`LoomMemoryCounters`**: what `memoryCounters()` returns.
- **`LoomDevOverlayProps`**: `{bottom?}`.
- **`LoomDevtoolsApi`**, **`LoomDevtoolsEvent`**: the event stream and one event, `{seq, t, type, ...}`.
