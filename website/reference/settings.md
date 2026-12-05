---
outline: [2, 3]
---

# Settings and build info

```ts
import {Loom} from 'react-native-loom';

Loom.transitions = false; // a runtime setting
if (Loom.renderer === 'loom') {
  // build info, read-only
}
```

`Loom` is one object, `LoomSettings & LoomBuildInfo`. Settings are read and written while the app runs,
and a change applies to work that starts afterwards: the next text draw, the next commit. Under stock
React Native, `renderer` is `'fabric'`, settings report their defaults, and writes do nothing (with a
development warning).

Startup overrides per platform are on [Configuration](/reference/configuration#runtime-settings).

## Settings

### `asyncText`

Draws paragraph text on a background queue.

<p class="api-meta"><code>boolean</code> · default <code>true</code> · iOS</p>

### `asyncTextFirstDraw`

A view's first drawing is asynchronous too. It only matters before the first paragraph mounts, so set it at the top of `index.js`.

<p class="api-meta"><code>boolean</code> · default <code>true</code> · iOS</p>

### `asyncTextResize`

A one-off resize of drawn text is redrawn in the background.

<p class="api-meta"><code>boolean</code> · default <code>true</code> · iOS</p>

### `earlyCreate`

Creates the host views of a large commit while layout runs. It is read per commit, but views already created stay as they are: set it at the top of `index.js` to cover the first screen.

<p class="api-meta"><code>boolean</code> · default <code>true</code></p>

### `deferHiddenViews`

Views that are `display: 'none'` when they first mount are created when they are first shown.

<p class="api-meta"><code>boolean</code> · default <code>true</code></p>

### `computeAhead`

With JavaScript on its own thread, the worker computes without waiting for the UI thread, and `measure` waits only for layout.

<p class="api-meta"><code>boolean</code> · default <code>true</code></p>

### `presentFirst`

Commits the frame to the render server right after results are applied.

<p class="api-meta"><code>boolean</code> · default <code>true</code> · iOS</p>

### `jankReporter`

Reports slow main-thread tasks, long frames and slow view applies longer than `jankBudgetMs`. See [Finding main-thread jank](/guide/tools/jank-reporter).

<p class="api-meta"><code>boolean</code> · default <code>true</code> · debug builds</p>

### `jankBudgetMs`

Milliseconds a main-thread task, frame or view apply may take before it is reported. The minimum is 1.

<p class="api-meta"><code>number</code> · default <code>50</code></p>

### `profileWorker`

Prints worker and commit timing, in builds with profiling compiled in.

<p class="api-meta"><code>boolean</code> · default <code>false</code></p>

### `propCheck`

Reports style values native would drop or misread, with the JSX line they came from.

<p class="api-meta"><code>boolean</code> · default <code>false</code> · development builds</p>

### `transitions`

`false` applies every `transition` at once: for tests, or an app-level reduce-animations switch.

<p class="api-meta"><code>boolean</code> · default <code>true</code></p>

```ts
Loom.transitions = !reduceMotion;
```

### `parallelText`

Measures the paragraphs of a large commit in parallel.

<p class="api-meta"><code>boolean</code> · read-only unless the build has <code>LOOM_PARALLEL_TEXT</code></p>

### `asyncMeasure`

`measure` callbacks run after the pending commits apply, instead of making JavaScript wait for them.

<p class="api-meta"><code>boolean</code> · read-only unless the build has <code>LOOM_ASYNC_MEASURE</code></p>

### `inlineCommits`

Computes a commit on the submitting thread when the worker is idle. Needs `computeAhead`.

<p class="api-meta"><code>boolean</code> · read-only unless the build has <code>LOOM_INLINE_COMMITS</code></p>

## Build info

### `renderer`

The native renderer in this build.

<p class="api-meta"><code>'loom' | 'fabric'</code> · read-only</p>

### `jsRenderer`

The JS renderer React runs on: Loom's own, or React Native's `ReactFabric`. A startup setting; see [Configuration](/reference/configuration#jsrenderer).

<p class="api-meta"><code>'loom' | 'fabric'</code> · read-only</p>

### `jsFold`

Host-only `View` and `Text` subtrees fold into one block. A startup setting; see [Folding](/guide/rendering/folding).

<p class="api-meta"><code>boolean</code> · read-only</p>

### `jsOnMainThread`

JavaScript runs on the thread that owns native views (`loom.js` is `main`). See [Choosing a mode](/guide/start/modes).

<p class="api-meta"><code>boolean</code> · read-only</p>

### `worker`

Layout runs on a worker thread.

<p class="api-meta"><code>boolean</code> · read-only</p>

### `version`

The `react-native-loom` package version.

<p class="api-meta"><code>string</code> · read-only</p>

### `snapshot`

First-screen snapshots are on. A startup setting; see [Snapshots](/guide/startup/).

<p class="api-meta"><code>boolean</code> · default <code>false</code></p>

### `snapshotTrace`

Prints one trace line per capture, replay and hydration step on the platform log.

<p class="api-meta"><code>boolean</code></p>

### `snapshotIgnoreSystemScheme`

Snapshots ignore light and dark mode, so one file serves both.

<p class="api-meta"><code>boolean</code></p>
