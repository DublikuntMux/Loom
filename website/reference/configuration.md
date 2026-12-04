# Configuration

Loom has four build switches. They have the same names and meaning on Android and iOS. Startup and runtime behaviour (JS renderer, snapshots, text, jank reporter) is set with the [runtime settings](#runtime-settings) below.

| Switch                   | Values                         | Effect                                                                                                                                                    |
| ------------------------ | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `loom.renderer`          | `true` (default), `false`      | Loom's renderer, or plain React Native (Fabric). With `false` the app uses React Native's own artifacts and no Loom code                                  |
| `loom.js`                | `background` (default), `main` | JavaScript on its own thread, or on the main thread. Decided at app startup; the Loom binaries are the same for both. See [Choosing a mode](/guide/modes) |
| `loom.compileFromSource` | `true`, `false` (default)      | Build Loom from source instead of using the prebuilt                                                                                                      |
| `loom.releaseProfiling`  | `true`, `false` (default)      | Release builds that keep DevTools and tracing, so a release build can be profiled                                                                         |

The prebuilt Loom core is the default. It is published as one artifact per build type, for debug,
debugOptimized, release and release profiling (Android) and Debug, Release and ReleaseProfiling (iOS).
Where JavaScript runs is not a build axis: one prebuilt serves both `loom.js` values, and switching it
changes only the app (a generated resource on Android, a generated one-file pod on iOS). No
`AppDelegate` or `MainApplication` edits are needed.

## Android

Set the switches in `android/gradle.properties`, or on the command line with `-P<name>=<value>`
(which wins):

```properties
# JavaScript on its own thread (the default)
loom.renderer=true
loom.js=background

# JavaScript on the main thread
loom.renderer=true
loom.js=main
```

`loom.settings.gradle` (see [Getting started](/guide/getting-started)) reads them. The prebuilt is
`io.github.ammarahm-ed:react-android` (plus `-profiling` for
`loom.releaseProfiling`), and Hermes keeps React Native's own `com.facebook` coordinates. The
repository comes from the `LOOM_MAVEN_REPOSITORY` environment variable (a local directory works).

Diagnostics that only exist in a source build, `loom.profile` (C++ and mount timers) and
`loom.cppTests`, imply `loom.compileFromSource=true`.

Runtime settings have their own section below. The `debug.loom.*` system properties are the
overrides with the highest precedence short of JavaScript (`adb shell setprop <name> <value>`, then
restart the app).

## iOS

Set the switches in `ios/Podfile.properties.json` (`{"loom.js": "main"}`), or in the environment at
`pod install` time, where the environment wins:

```bash
# JavaScript on the main thread
env loom.js=main pod install

# Plain React Native
env loom.renderer=false pod install
```

`Loom.react_native_path` in the Podfile reads the switches and sets up the build. `loom.js` is written, at
`pod install`, into a generated `LoomRuntimeConfig` pod (one Objective-C file, added to your app target
automatically) whose `+load` hands it to Loom before `main`; changing it needs a `pod install` and a rebuild
of that pod only. The prebuilt is
`react-native-artifacts` under the `io.github.ammarahm-ed` group, with React Native's classifiers
(`reactnative-core-release`, ...); `loom.releaseProfiling` selects the
`release-profiling` core for Release. The internal `RCT_LOOM_*_IOS` variables are derived from the
switches; do not set them.

iOS draws paragraph text on a background queue when it changes inside a box of the same size
([Asynchronous text on iOS](/guide/async-text)).

Runtime settings have their own section below. `NSUserDefaults` keys, also accepted as launch
arguments such as `-LoomAsyncText NO`, are the overrides with the highest precedence short of JavaScript.

## Runtime settings

The build switches above are fixed when the app is built. These settings are held in one native table
and read by the renderer, the hosts and JavaScript:

```js
import {Loom} from 'react-native-loom';

Loom.asyncText = false;
Loom.jankBudgetMs = 30;
Loom.jsOnMainThread; // read-only build info
Loom.jsRenderer; // 'loom' | 'fabric', a startup setting, read-only
```

Each setting is a native atomic read with a relaxed load, so a read costs what a constant would. A
write applies to work that starts afterwards: the next text draw, the next commit. Nothing is done
per node. Settings that matter mostly at startup (`earlyCreate`, `asyncTextFirstDraw`) should be
written at the top of `index.js`, before the first screen renders. The startup settings (`jsRenderer`,
`jsFold`) and the read-only build info cannot be written from JavaScript at all; set them natively.

### Summary

Defaults are per platform: iOS / Android. "Native key" is the key in the `Loom` dictionary of
`Info.plist` and the suffix of `loom.<name>` in the Android manifest.

| Setting                                                     | Type                                      | Default (iOS / Android)                        | Platforms           | Override (debugging): iOS key / Android property                              |
| ----------------------------------------------------------- | ----------------------------------------- | ---------------------------------------------- | ------------------- | ----------------------------------------------------------------------------- |
| [`asyncText`](#asynctext)                                   | boolean                                   | `true` / not used                              | iOS                 | `LoomAsyncText`                                                               |
| [`asyncTextFirstDraw`](#asynctextfirstdraw)                 | boolean                                   | `true` / not used                              | iOS                 | `LoomAsyncTextFirstDraw`                                                      |
| [`asyncTextResize`](#asynctextresize)                       | boolean                                   | `true` / not used                              | iOS                 | `LoomAsyncTextResize`                                                         |
| [`earlyCreate`](#earlycreate)                               | boolean                                   | `true` / `true`                                | both, desktop hosts | `LoomEarlyCreate` / `debug.loom.earlycreate`                                  |
| [`deferHiddenViews`](#deferhiddenviews)                     | boolean                                   | `true` / `true`                                | both, desktop hosts | `LoomDeferHiddenViews` / `debug.loom.deferhidden`                             |
| [`computeAhead`](#computeahead)                             | boolean                                   | `true` / `true`                                | both, desktop hosts | `LoomComputeAhead` / `debug.loom.computeahead`                                |
| [`presentFirst`](#presentfirst)                             | boolean                                   | `true` / `true` (acts on iOS only)             | iOS                 | `LoomPresentFirst` / `debug.loom.presentfirst`                                |
| [`jankReporter`](#jankreporter)                             | boolean                                   | `true` / `true`                                | both, debug builds  | `LoomJankReporter` / `debug.loom.jank`                                        |
| [`jankBudgetMs`](#jankbudgetms)                             | number, min 1                             | `50` / `50`                                    | both, debug builds  | `LoomJankBudgetMs` / `debug.loom.jank_budget_ms`                              |
| [`profileWorker`](#profileworker)                           | boolean                                   | `false` / `false` (`true` with `loom.profile`) | both                | `LoomProfileWorker`, env `LOOM_PROFILE_WORKER=1` / none                       |
| [`jsRenderer`](#jsrenderer)                                 | boolean (reads as `'loom'` or `'fabric'`) | `false` / `false`                              | both                | `LoomJsRenderer` / `debug.loom.js_renderer`                                   |
| [`jsFold`](#jsfold)                                         | boolean, read-only                        | `false` / `false` (Expo plugin: `true`) | both                | `LoomJsFold` / `debug.loom.js_fold`                                           |
| [`snapshot`](#snapshot)                                     | boolean                                   | `false` / `false`                              | both                | `LoomSnapshot` / `debug.loom.snapshot`                                        |
| [`snapshotTrace`](#snapshottrace)                           | boolean                                   | `false` / `false`                              | both                | `LoomSnapshotTrace` / `debug.loom.snapshot_trace`                             |
| [`snapshotIgnoreSystemScheme`](#snapshotignoresystemscheme) | boolean                                   | `false` / `false`                              | both                | `LoomSnapshotIgnoreSystemScheme` / `debug.loom.snapshot_ignore_system_scheme` |
| [`propCheck`](#propcheck)                                   | boolean                                   | `false` / `false`                              | both, debug builds  | `LoomPropCheck` / `debug.loom.prop_check`                                     |
| [`transitions`](#transitions)                               | boolean                                   | `true` / `true`                                | both                | `LoomTransitions` / `debug.loom.transitions`                                  |
| [`parallelText`](#compile-time-options)                     | boolean                                   | compile-time option, `false` unless built in   | both, desktop hosts | `LoomParallelText` / `debug.loom.paralleltext`                                |
| [`inlineCommits`](#compile-time-options)                    | boolean                                   | compile-time option, `false` unless built in   | both, desktop hosts | `LoomInlineCommits` / `debug.loom.inlinecommits`                              |
| [`asyncMeasure`](#compile-time-options)                     | boolean                                   | compile-time option, `false` unless built in   | both, desktop hosts | `LoomAsyncMeasure` / none                                                     |

### Resolution order

At startup the host resolves each setting in this order, each step replacing the last:

1. the built-in default;
2. the app's native config: iOS `Info.plist`, a `Loom` dictionary keyed by setting name; Android,
   `<meta-data android:name="loom.<name>" android:value="...">` in `AndroidManifest.xml`;
3. the debugging overrides: iOS `NSUserDefaults` (including launch arguments) and the
   `LOOM_PROFILE_WORKER` environment variable; Android `debug.loom.*` system properties;
4. JavaScript writes, at any time after.

```xml
<application ...>
  <meta-data android:name="loom.jsRenderer" android:value="true" />
  <meta-data android:name="loom.jankBudgetMs" android:value="30" />
</application>
```

```xml
<!-- Info.plist -->
<key>Loom</key>
<dict>
  <key>asyncText</key><false/>
  <key>jankBudgetMs</key><integer>30</integer>
</dict>
```

With Expo, the config plugin writes `jsRenderer` for you (plugin option `jsRenderer: "loom"`; see
[Getting started](/guide/installation#expo)).

Rules for the JS object:

- An unknown name throws. Assigning to a read-only value throws a `TypeError`.
- Assigning a setting the current platform does not use does nothing; reading it returns its
  default.
- A boolean setting takes a boolean and a number setting takes a number; anything else throws a
  `TypeError`.
- A [compile-time option](#compile-time-options) that is not built in reads `false`, and a write is
  refused as read-only.
- Under stock React Native (`loom.renderer=false`) `Loom` still imports. `renderer` is `'fabric'`,
  the other settings report their defaults, and writes do nothing (with a development warning).

### `asyncText`

|                      |                                                                       |
| -------------------- | --------------------------------------------------------------------- |
| Type, default        | boolean, `true`                                                       |
| Platforms            | iOS                                                                   |
| Native config key    | `asyncText`                                                           |
| Override (debugging) | `NSUserDefaults` `LoomAsyncText`, launch argument `-LoomAsyncText NO` |

Draw paragraph text on a background queue when it changes inside a box of the same size; see
[Asynchronous text on iOS](/guide/async-text). With it off, drawings run in `drawRect:` and the
text counters report `syncDisabled`. Read on every draw, so a change applies to the next one.

### `asyncTextFirstDraw`

|                      |                                                                  |
| -------------------- | ---------------------------------------------------------------- |
| Type, default        | boolean, `true` (build default `LOOM_IOS_ASYNC_TEXT_FIRST_DRAW`) |
| Platforms            | iOS                                                              |
| Native config key    | `asyncTextFirstDraw`                                             |
| Override (debugging) | `NSUserDefaults` `LoomAsyncTextFirstDraw`                        |

Draw a paragraph's first appearance in the background too, so its text appears a frame after the
view. Applies to views that draw for the first time after the write; set it at the top of
`index.js` to cover the first screen.

### `asyncTextResize`

|                      |                                        |
| -------------------- | -------------------------------------- |
| Type, default        | boolean, `true`                        |
| Platforms            | iOS                                    |
| Native config key    | `asyncTextResize`                      |
| Override (debugging) | `NSUserDefaults` `LoomAsyncTextResize` |

Redraw a one-off resize (a commit, not an animation) in the background. Applies to the next resize.

### `earlyCreate`

|                      |                                                              |
| -------------------- | ------------------------------------------------------------ |
| Type, default        | boolean, `true`                                              |
| Platforms            | iOS, Android, desktop hosts (`kLoomPlatformDesktop`)         |
| Native config key    | `earlyCreate` (Android: `loom.earlyCreate`)                  |
| Override (debugging) | `NSUserDefaults` `LoomEarlyCreate`; `debug.loom.earlycreate` |

A commit that creates many views (a first screen, a navigation) sends their creates to the UI
thread as soon as it knows them, so views are built while the worker lays them out. Read per
commit; it only matters for large commits, so set it at the top of `index.js` to cover the first
screen.

### `deferHiddenViews`

|                      |                                                                   |
| -------------------- | ----------------------------------------------------------------- |
| Type, default        | boolean, `true`                                                   |
| Platforms            | iOS, Android, desktop hosts                                       |
| Native config key    | `deferHiddenViews` (Android: `loom.deferHiddenViews`)             |
| Override (debugging) | `NSUserDefaults` `LoomDeferHiddenViews`; `debug.loom.deferhidden` |

A view that is `display: none` (or hidden offscreen) when it first mounts is not created until it
is shown. A view hidden after it was created stays, hidden.

### `computeAhead`

|                      |                                                                |
| -------------------- | -------------------------------------------------------------- |
| Type, default        | boolean, `true`                                                |
| Platforms            | iOS, Android, desktop hosts                                    |
| Native config key    | `computeAhead` (Android: `loom.computeAhead`)                  |
| Override (debugging) | `NSUserDefaults` `LoomComputeAhead`; `debug.loom.computeahead` |

The worker computes the next commit without waiting for the UI thread to apply the previous result,
and, with JavaScript on its own thread, `measure` waits only for layout to be computed, not for views
to be mounted. `measure` stays synchronous.

### `presentFirst`

|                      |                                                                |
| -------------------- | -------------------------------------------------------------- |
| Type, default        | boolean, `true`                                                |
| Platforms            | iOS (only where the host provides `presentNow`)                |
| Native config key    | `presentFirst`                                                 |
| Override (debugging) | `NSUserDefaults` `LoomPresentFirst`; `debug.loom.presentfirst` |

After the UI thread has applied results, hand the frame to the render server right away (at most once
per 16 ms) instead of when the run loop turn ends, so work queued behind the apply, such as another
library's setup, does not hold up what was just mounted.

### `jankReporter`

|                      |                                                                           |
| -------------------- | ------------------------------------------------------------------------- |
| Type, default        | boolean, `true`                                                           |
| Platforms            | iOS, Android (the reporter exists in debug builds only)                   |
| Native config key    | `jankReporter` (Android: `loom.jankReporter`)                             |
| Override (debugging) | `NSUserDefaults` `LoomJankReporter`; `debug.loom.jank` (`0` turns it off) |

Report main-thread tasks over the budget; see [Finding main-thread jank](/guide/jank-reporter). Read
on every task, so it can be switched while running.

### `jankBudgetMs`

|                      |                                                                  |
| -------------------- | ---------------------------------------------------------------- |
| Type, default        | number, `50`; minimum `1`                                        |
| Platforms            | iOS, Android (debug builds)                                      |
| Native config key    | `jankBudgetMs` (Android: `loom.jankBudgetMs`)                    |
| Override (debugging) | `NSUserDefaults` `LoomJankBudgetMs`; `debug.loom.jank_budget_ms` |

Milliseconds a main-thread task may take before the jank reporter reports it. On Android the Java
half of the reporter is updated with each write.

### `profileWorker`

|                      |                                                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Type, default        | boolean, `false` (Android: `true` when built with `loom.profile=true`)                                           |
| Platforms            | iOS, Android                                                                                                     |
| Native config key    | `profileWorker` (Android: `loom.profileWorker`)                                                                  |
| Override (debugging) | iOS environment `LOOM_PROFILE_WORKER=1`, `NSUserDefaults` `LoomProfileWorker`; Android build flag `loom.profile` |

Print worker and commit timing. Most of the timing code is compiled in only with
`loom.profile=true` on Android; the setting then switches its output.

### `jsRenderer`

|                      |                                                                                                     |
| -------------------- | --------------------------------------------------------------------------------------------------- |
| Type, default        | startup setting, `false` (reads as `'fabric'`; `true` reads as `'loom'`)                            |
| Platforms            | iOS, Android                                                                                        |
| Native config key    | `jsRenderer` (Android: `loom.jsRenderer`; Expo plugin option `jsRenderer: "fabric" \| "loom"`)      |
| Override (debugging) | `NSUserDefaults` `LoomJsRenderer`, launch argument `-LoomJsRenderer loom`; `debug.loom.js_renderer` |

Which JavaScript renderer React runs on: React Native's own `ReactFabric` (default) or Loom's own.
The renderer is chosen before React loads, so a restart applies a change and JavaScript sees the
value as read-only (`Loom.jsRenderer` is `'loom'` or `'fabric'`). It is independent of
`loom.renderer`, which replaces the native renderer. See [Loom's JS renderer](/guide/js-renderer/).

### `jsFold`

|                      |                                                     |
| -------------------- | --------------------------------------------------- |
| Type, default | startup setting, `false` natively; the Expo plugin option `jsFold` defaults to `true` and writes it |
| Platforms            | iOS, Android                                        |
| Native config key    | `jsFold` (Android: `loom.jsFold`)                   |
| Override (debugging) | `NSUserDefaults` `LoomJsFold`; `debug.loom.js_fold` |

With Loom's JS renderer, run the `View` and `Text` trees that `react-native-loom/babel` compiled into
blocks as one fiber each. Without the setting the compiled code builds the plain elements. Ignored
under the Fabric JS renderer. Read-only for JavaScript (`Loom.jsFold`). See
[Loom's JS renderer](/guide/js-renderer/).

### `snapshot`

|                      |                                                        |
| -------------------- | ------------------------------------------------------ |
| Type, default        | boolean, `false`                                       |
| Platforms            | iOS, Android                                           |
| Native config key    | `snapshot` (Android: `loom.snapshot`)                  |
| Override (debugging) | `NSUserDefaults` `LoomSnapshot`; `debug.loom.snapshot` |

First-screen snapshots: capture the native tree once a screen is ready and replay it before
JavaScript runs on the next launch of the same route. With it off nothing in the snapshot path runs
and a launch is unchanged. Needs `jsRenderer: 'loom'`: under ReactFabric, `capture` records nothing. See [First-screen snapshots](/guide/snapshots/), [Setup](/guide/snapshots/setup) and the
[tuning properties](#snapshot-tuning) below.

### `snapshotTrace`

|                      |                                                                   |
| -------------------- | ----------------------------------------------------------------- |
| Type, default        | boolean, `false`                                                  |
| Platforms            | iOS, Android                                                      |
| Native config key    | `snapshotTrace` (Android: `loom.snapshotTrace`)                   |
| Override (debugging) | `NSUserDefaults` `LoomSnapshotTrace`; `debug.loom.snapshot_trace` |

Log one trace line per capture, replay and hydration step through the platform logger. It only
narrows what `snapshot` already enables. See [Debugging](/guide/snapshots/debugging).

### `snapshotIgnoreSystemScheme`

|                      |                                                                                                                            |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Type, default        | boolean, `false`                                                                                                           |
| Platforms            | iOS, Android                                                                                                               |
| Native config key    | `snapshotIgnoreSystemScheme` (Android: `loom.snapshotIgnoreSystemScheme`; Expo plugin option `snapshotIgnoreSystemScheme`) |
| Override (debugging) | `NSUserDefaults` `LoomSnapshotIgnoreSystemScheme`; `debug.loom.snapshot_ignore_system_scheme`                              |

Snapshots ignore the system light/dark scheme, so one file serves both. Use it when the app draws
its own theme. It is a startup setting.

### `propCheck`

|                      |                                                           |
| -------------------- | --------------------------------------------------------- |
| Type, default        | boolean, `false`                                          |
| Platforms            | iOS, Android (development builds)                         |
| Native config key    | `propCheck` (Android: `loom.propCheck`)                   |
| Override (debugging) | `NSUserDefaults` `LoomPropCheck`; `debug.loom.prop_check` |

Report style values native would drop or misread (`color: 'reed'`, `width: '10px'`) as a warning,
with the component and the JSX line that passed them. Set `Loom.propCheck = true` at runtime.

### `transitions`

|                      |                                                            |
| -------------------- | ---------------------------------------------------------- |
| Type, default        | boolean, `true`                                            |
| Platforms            | iOS, Android                                               |
| Native config key    | `transitions` (Android: `loom.transitions`)                |
| Override (debugging) | `NSUserDefaults` `LoomTransitions`; `debug.loom.transitions` |

`false` makes every `transition` style apply at once: for tests and screenshots, or an app's own
reduce-animations switch. The system's reduce motion setting does the same while it is on.
Set `Loom.transitions = false` at runtime.

### Compile-time options

Three settings exist only when the build defines them to `1` for every target of the core:
`LOOM_PARALLEL_TEXT` (`parallelText`), `LOOM_INLINE_COMMITS` (`inlineCommits`) and
`LOOM_ASYNC_MEASURE` (`asyncMeasure`). They are off in the prebuilt and in a normal source build
because they had no measured gain, or break libraries. Without the define the setting keeps its name
(so code that writes it keeps working), reads `false`, and a write is refused as read-only. With it
built in, the per-platform defaults are: `parallelText` on for iOS and desktop hosts, off on Android;
`inlineCommits` and `asyncMeasure` on.

| Setting         | What it does                                                                                                                                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `parallelText`  | Measure the paragraphs of a large commit on several cores before the real layout pass. On a desktop host it also needs `LoomPlatformTraits::parallelFor`                                                           |
| `inlineCommits` | Compute every commit on the submitting thread when the worker is idle, not only small ones. Needs `computeAhead` to be useful                                                                                      |
| `asyncMeasure`  | Deliver `measure`, `measureInWindow` and `measureLayout` callbacks after pending commits apply, instead of making JavaScript wait. Breaks libraries that rely on `measure` answering synchronously, as Fabric does |

### Snapshot tuning

These are read when a snapshot is captured or replayed. They are properties of the process, not
`Loom` settings: they cannot be set from JavaScript or the manifest.

| Name                                                     | Platform                                  | Default                       | Meaning                                                                                                                                                                      |
| -------------------------------------------------------- | ----------------------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `debug.loom.prune_margin` / env `LOOM_PRUNE_MARGIN`      | Android system property / iOS environment | `1.0`                         | Screens of content kept below the top of the window when the tail of a children list is cut from a snapshot. Accepted range above 0.1 and below 10; anything else is ignored |
| `debug.loom.prune_min_rows` / env `LOOM_PRUNE_MIN_ROWS`  | Android system property / iOS environment | `2`                           | Children kept past the fold of a cut container, so a slightly taller window still finds replayed rows. Accepted range 0 to 100                                               |
| `-LoomReplaySliceMs <ms>`                                | iOS launch argument or `NSUserDefaults`   | `4`                           | Time budget of one main-queue slice while the replayed tree is mounted (up to 48 operations per slice). `100` or more mounts the replay in one pass                          |
| `-LoomSnapshotLaunchKey <key>` / `LoomSnapshotLaunchKey` | iOS launch argument / `NSUserDefaults`    | the deep link, else `default` | Names the launch key. See [Setup](/guide/snapshots/setup#name-the-launch)                                                                                                    |

Example: `adb shell setprop debug.loom.prune_margin 1.5`, then restart the app. On iOS set
`LOOM_PRUNE_MARGIN` in the scheme's environment (or `SIMCTL_CHILD_LOOM_PRUNE_MARGIN` with
`simctl launch`).

Snapshots are stored under `loom-snapshots` in the app's files directory (Android) or Caches
directory (iOS), at most 16 files and 4 environments per route. A runtime snapshot is used only when
the app version, build number, color scheme, variant, locale, font scale and window size (within one
dp) match the launch. Bundled snapshots match more loosely; see
[Bundled snapshots](/guide/snapshots/bundled).

### Signals

Signals have no runtime setting of their own and need `jsRenderer` on; see [Loom state](/guide/signals/).

### Read-only build info

| Name             | Type                   | Meaning                                                                                |
| ---------------- | ---------------------- | -------------------------------------------------------------------------------------- |
| `renderer`       | `'loom'` or `'fabric'` | The renderer the app runs (`loom.renderer`)                                            |
| `jsRenderer`     | `'loom'` or `'fabric'` | The JavaScript renderer (see [`jsRenderer`](#jsrenderer))                              |
| `jsFold`         | boolean                | See [`jsFold`](#jsfold)                                                                |
| `jsOnMainThread` | boolean                | JavaScript runs on the thread that owns native views (`loom.js=main`)                  |
| `worker`         | boolean                | Layout, text and diffing run on a worker thread (always `true` with the Loom renderer) |
| `version`        | string                 | The `react-native-loom` package version                                                |

## Desktop and headless hosts

A host that has no Gradle or CocoaPods configuration sets the mode from its own config, before the first
binding or runtime scheduler exists, with `LoomHost::setJavaScriptOnUIThread(bool)`
(`react/renderer/loom/host/LoomHost.h`; it wraps `LoomJavaScriptThread::set`). Nothing set means the UI
thread. The value is fixed once read; changing it later is a debug assertion. It also names its
platform with `LoomSettings::configurePlatform(kLoomPlatformDesktop)`; see
[Implementing a platform](/guide/platforms#startup-for-a-third-party-host).
