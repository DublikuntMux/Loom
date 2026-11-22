/**
 * Loom's runtime settings. Read and write them while the app runs; a change
 * applies to work that starts afterwards (the next text draw, the next commit).
 *
 * Under stock React Native (Fabric) `Loom` still imports: `renderer` is
 * 'fabric', the other settings report their defaults, and writes do nothing
 * (with a development warning).
 */
export interface LoomSettings {
  /** iOS. Draw paragraph text on a background queue. Default true. */
  asyncText: boolean;
  /**
   * iOS. A view's first drawing is asynchronous too. Default true. Only
   * matters before the first paragraph mounts: set it at the top of index.js.
   */
  asyncTextFirstDraw: boolean;
  /** iOS. A one-off resize of drawn text is redrawn in the background. Default true. */
  asyncTextResize: boolean;
  /**
   * Create host views for a large commit while layout runs. Default true on
   * iOS and Android. Consulted per commit, but views already created stay as
   * they are: set it at the top of index.js to cover the first screen.
   */
  earlyCreate: boolean;
  /** Measure the paragraphs of a large commit in parallel. Compile-time option (LOOM_PARALLEL_TEXT): `false` and read-only unless the build includes it. */
  parallelText: boolean;
  /** Report main-thread tasks over `jankBudgetMs` (debug builds). Default true. */
  jankReporter: boolean;
  /** Milliseconds a main-thread task may take before it is reported (minimum 1). Default 50. */
  jankBudgetMs: number;
  /** Print worker and commit timing (builds with profiling compiled in). Default false. */
  profileWorker: boolean;
  /** Deliver `measure` callbacks after the pending commits apply instead of making JavaScript wait for them. Compile-time option (LOOM_ASYNC_MEASURE): `false` and read-only unless the build includes it. */
  asyncMeasure: boolean;
  /** Do not create views that are `display: none` when they first mount until they are shown. */
  deferHiddenViews: boolean;
  /** The worker computes without waiting for the UI thread, and `measure` waits only for layout (JavaScript on its own thread). Default true. */
  computeAhead: boolean;
  /** Compute every commit on the submitting thread when the worker is idle (needs computeAhead). Compile-time option (LOOM_INLINE_COMMITS): `false` and read-only unless the build includes it. */
  inlineCommits: boolean;
  /** Commit the frame to the render server right after results are applied (iOS). Default true; only iOS acts on it. */
  presentFirst: boolean;
}

export interface LoomBuildInfo {
  /** 'loom' under the Loom renderer, 'fabric' under stock React Native. */
  readonly renderer: 'loom' | 'fabric';
  /** The JS renderer React runs on: Loom's own, or React Native's `ReactFabric`. A startup setting (Android `debug.loom.js_renderer` or manifest `loom.jsRenderer`, iOS `LoomJsRenderer` or the `Loom` dictionary). */
  readonly jsRenderer: 'loom' | 'fabric';
  /** With the Loom JS renderer, `View` and `Text` create their host elements directly, without their wrapper fibers. A startup setting (Android `debug.loom.js_elide` or manifest `loom.jsElide`, iOS `LoomJsElide`), read-only; ignored on the Fabric JS renderer. */
  readonly jsElide: boolean;
  /** With `jsElide`, host-only `View` / `Text` subtrees are folded into one block fiber. A startup setting (Android `debug.loom.js_fold` or manifest `loom.jsFold`, iOS `LoomJsFold`), read-only. */
  readonly jsFold: boolean;
  /** With `jsFold`, components that use no hooks are called by the parent's render and folded into its block. A startup setting (Android `debug.loom.js_inline` or manifest `loom.jsInline`, iOS `LoomJsInline`), read-only. */
  readonly jsInline: boolean;
  /** JavaScript runs on the thread that owns native views (the app's `loom.js` startup setting is `main`). */
  readonly jsOnMainThread: boolean;
  /** Layout runs on a worker thread (LOOM_WORKER). */
  readonly worker: boolean;
  /** The react-native-loom package version. */
  readonly version: string;
}

export const Loom: LoomSettings & LoomBuildInfo;
