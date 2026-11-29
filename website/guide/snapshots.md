---
aside: false
---

# First-screen snapshots

A snapshot is a copy of the first screen of your app, saved on the device after a launch that
rendered it normally. On the next cold launch, Loom builds that screen natively and puts it on
screen **before the JavaScript bundle has finished loading**. When React runs, it adopts the views
that are already there instead of creating them (hydration), so the app behaves as if it had
rendered them itself.

The screen the user sees first is the one they saw last time, drawn at native speed. Snapshots are
off by default; with the setting off, nothing in the snapshot path runs.

::: info Numbers on this page
Timings are from one Sony SO-01M (Android) and one iPhone, on cold launches, alternating builds with
snapshots off and on, three runs each. They show the shape of the effect on one app, not a promise
for yours.
:::

## What it does for a launch

First content visible is the later of two moments: the content has appeared, and the splash is
gone. On the benchmark app:

| First content visible (ms) | Snapshots off | Snapshots on |
|---|---|---|
| iPhone | 441, 451, 454 | 241, 239, 226 |
| Sony, with [LoomShell](/guide/loom-shell) regions | about 470 to 500 | 241, 261, 269 |

On the Sony with a plain snapshot (no shell regions), the first replayed frame came at 320, 334
and 346 ms with the earlier prune and about 309 ms with the current default.

That is about 210 ms sooner on the iPhone. Interactive is later, not sooner: with snapshots on,
the screen is interactive about 45 ms later on the iPhone and about 90 ms later on the Sony,
because hydration finishes after the first frame. The extra time is the rows' own setup work (for
example Reanimated's swipeable rows), which happens in either case; it is just no longer hidden
behind the splash. Snapshots improve when the user sees the app, not when it can be tapped.

## Enabling

Snapshots are a Loom setting named `snapshot`.

| Platform | How |
|---|---|
| Android | `adb shell setprop debug.loom.snapshot 1`, or the manifest meta-data `loom.snapshot` |
| iOS | the `LoomSnapshot` user default or launch argument (`-LoomSnapshot YES`), or `snapshot` in the `Loom` dictionary of `Info.plist` |

`snapshotTrace` (`debug.loom.snapshot_trace`, `LoomSnapshotTrace`) adds one log line per step; see
[Debugging](#debugging). Both take effect after a restart.

Then tell Loom when the screen is ready, once per launch:

```js
import {LoomSnapshot} from 'react-native/Libraries/Loom';

// after the first screen has its content, for example in an effect or a navigation callback
LoomSnapshot.capture('home');
```

`capture(routeKey, options)` names the screen. The key is the file the snapshot is stored under.

| Option | Effect |
|---|---|
| `maxAgeMs` | How long the snapshot stays valid. Default 24 hours; an older one is a miss and is deleted |
| `sensitive: true` | Never write a snapshot for this screen |

`LoomSnapshot.disable(routeKey)` forgets a route's snapshot now. `LoomSnapshot.isReplayed()` and
`LoomSnapshot.isHydrating()` tell your code what the launch is doing.

`capture` does something only on a launch that was not replayed. After a replayed launch it is a
no-op, so the saved snapshot is refreshed when it expires, when the environment changes, or after
it was dropped. Call it unconditionally.

Recording starts with the first render and stops by itself after 20,000 nodes or 20 seconds, so an
app that never calls `capture` does not keep recording.

## How a launch works for the user

1. The first launch is normal. Loom records the screen as it renders, and `capture` saves it.
2. The next cold launch finds the file for the launch key. Native code builds the saved tree on
   a worker thread while the bundle loads, and the first replayed frame appears.
3. React renders. For each view it walks the replayed tree and adopts a view that matches. The
   adopted views start receiving events.
4. Anything React did not claim is removed in the commit that mounts the real content.

<LoomDiagram name="snapshotlaunch" />

The replayed screen is a picture of the last launch's content. It is not data: text and images
are what they were, and React replaces what differs.

## What is captured

| | |
|---|---|
| Tree | The first screen of the surface, pruned to what fits in the window plus a margin |
| Files | One file per route and environment; at most 8 routes are kept, least recently used out |
| Launch key | The deep link that opened the app, or `default`. The benchmark app names it explicitly |
| Environment | App version, color scheme, locale, font scale and window size (within 1 dp). Any difference is a miss |
| Age | Default 24 hours, set with `maxAgeMs` |

On Android the launch key is the launching intent's data URI, then `default`. On iOS it is the
`LoomSnapshotLaunchKey` user default or the `-LoomSnapshotRoute` launch argument, then `default`.
The store remembers which route a launch key led to when `capture` saved it, and loads that
route's file on the next launch with the same key.

Layout is not stored for ordinary views: positions are computed again at replay, in the window the
launch has. (A [LoomShell](/guide/loom-shell) region's placeholders are the exception; they sit at
their captured frames.)

### Pruning

A list that is thousands of rows long should not be stored whole. At export, a container's
children past the window are dropped: the tail only, never the middle, and never an ancestor of
something kept. The defaults keep one window of margin and at least two rows past the fold. React
appends the rest a few hundred milliseconds later. On the Sony, the default prune keeps 690 nodes
where the previous one kept 830.

| | Android | iOS (environment) | Default |
|---|---|---|---|
| Margin, in windows | `debug.loom.prune_margin` | `LOOM_PRUNE_MARGIN` | 1.0 |
| Rows kept past the fold | `debug.loom.prune_min_rows` | `LOOM_PRUNE_MIN_ROWS` | 2 |

A container whose `justifyContent` is not `flex-start` or `space-between` is not cut, because
its layout depends on all its children.

A `LoomList`'s visible rows are replayed as they were captured and stay on screen
until the list mounts its own cells, in the commit right after hydration. Scrolling works from then
on.

## Misses and fallback

A launch with no usable snapshot is a normal launch, with no delay: no file for the launch key,
a different environment, an expired file, an unreadable file, a snapshot version that Loom no
longer reads, a disabled route, or the setting off. Stale files are deleted. The first launch
after any such miss captures a fresh snapshot.

If React's first render does not match the replayed tree, React renders that part itself and the
mismatch is counted. Two mismatches in a row (a successful hydration resets the count) disable the
route and delete its file. A disabled route stays a normal launch until the app version changes. The count is per route, so one bad screen does
not turn off the others.

What counts as a mismatch: a different view type in the same place, or text that is not equal.
A prop that differs (a width the layout measured, a value a later render set) is not a mismatch:
the view is adopted and the new props are written over it.

## What cannot be snapshotted

A snapshot is JSON. A node whose props cannot be written as JSON, or rebuilt from it, would
crash the replay, so capture refuses it.

| Prop | Reason |
|---|---|
| A native prop holding a host object (a Nitro hybrid object, a Reanimated shared value, a class instance) | Not representable; replaying one would make the view's props parse throw |
| A native prop holding an object that contains functions | Same |
| Anything nested more than six levels deep | Treated as unsafe |

A top-level function prop (an event handler) is fine: it is never sent to native. Props that the
component's view config does not declare are never sent either, so they do not count (for example
a `ScrollView`'s `refreshControl` element).

When capture finds one of these on the screen, it saves nothing, drops the route's older snapshot,
and logs the prop's name under `snapshotTrace`. The launch is normal. To keep snapshots for the
screen, take the prop off the first screen. (Content inside a [LoomShell](/guide/loom-shell)
region is checked too, even though it is replaced by placeholders.)

Components that draw with their own native code are replayed as the views they create, with the
props that reached native. A custom native view whose state is not in its props will show its
initial state until React adopts it.

Some libraries only create content after JS runs. Where React renders nothing for a replayed view
yet (a safe-area provider that withholds its children until its first event), the replayed views are
removed when the real children mount. The swap looks the same because the replay is the same
picture.

Events: touches on a replayed view are dropped until React adopts it. Other events a replayed view
emits before adoption (a layout report, a scroll event) are kept, the latest of each type per node
up to eight, and delivered when it is adopted.

## Splash screens

An app that keeps its native splash up until JavaScript hides it would cover the replay. Loom
reports the first replayed frame so the splash can go as soon as the replay is on screen.

JavaScript:

```js
import {LoomSnapshot} from 'react-native/Libraries/Loom';

// true for the whole launch whose first screen was replayed
if (LoomSnapshot.isReplayed()) {
  // skip your own JS splash: the replay is already on screen and its first render has none
}
```

Native, on iOS, a notification posted on the main thread when the replayed frame has been committed
to Core Animation:

```objc
[[NSNotificationCenter defaultCenter]
    addObserverForName:@"LoomSnapshotFirstFrame" object:nil
    queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
      // hide the splash, no fade: the replay is already underneath it
    }];
```

Native, on Android, on the UI thread at the next vsync after the replayed batch was applied:

```kotlin
LoomSnapshotEvents.addFirstFrameListener(
    object : LoomSnapshotEvents.FirstFrameListener {
      override fun onFirstReplayedFrame() { /* hide the splash */ }
    })
```

Both fire at most once per process, and only when a replay produced a frame; a miss never fires
them. On Android, registering after it fired runs the listener at once; on iOS, register the observer before launch finishes. Keep your existing JS hide
call as well: a launch with no snapshot never fires the hook, and the JS call covers it.

`apps/loom-bench-app` has a worked example with `react-native-bootsplash`: `src/store.ts` skips
the JS splash when `isReplayed()` and hides the native one otherwise,
`ios/LoomBenchApp/BenchProbe.mm` observes the notification and calls `RNBootSplash`'s hide, and
`android/app/src/main/java/com/loombenchapp/MainActivity.kt` registers the listener through
reflection (so the same source builds against stock React Native) and does the same.

## Privacy

A snapshot is a copy of what was on screen, on disk, in the app's private storage (`filesDir` on
Android, Caches on iOS). Treat it like any cache of screen content.

- A screen marked `sensitive: true` is never written.
- A region wrapped in [LoomShell](/guide/loom-shell) never reaches disk as content: its text and
  images are replaced by placeholders before the file is saved.
- `LoomSnapshot.disable(route)` removes a route's snapshot at once.
- A new app version, a different locale, theme, font scale or window size makes the old file a miss
  and deletes it.
- The environment key holds no personal data.

There is no native deny list. `sensitive` and `LoomShell` are the controls.

## Debugging

Turn on `snapshotTrace` with `snapshot`. Every step logs one line through the platform logger
(Logcat on Android, the console on iOS): the prune config and what was dropped, the load (`hit`/`miss`,
read and parse milliseconds), `replay stage` timings (create nodes, set children, complete root),
`mirror handed`, each hydration miss with its reason (`why=type` or `why=text`), the Adopt count,
stale mirror removals, and `capture skipped: unsupported prop ...`.

The named marks are `snapshot_replay_begin`, `snapshot_replay_end`, `snapshot_first_frame` and
`snapshot_hydrate_end`, plus load, read and parse timings. On Android, `snapshot_first_frame`
is the replay end; the real first frame is the `LoomSnapshotEvents` callback.

On iOS the replay is mounted in time-boxed slices of 4 ms so JavaScript can start between them.
`-LoomReplaySliceMs <ms>` changes the budget; 100 or more mounts the replay in one pass.

## Measuring it

"The app is visible" and "the app is ready" are different, and snapshots move only the first.
Record both:

| Mark | Meaning |
|---|---|
| First content visible | The later of content in the window and the splash gone |
| Screen interactive | The screen's own content is ready for input |

The rules the community TTI work uses (Callstack) apply: measure cold starts only, foreground only,
and on iOS discard launches where the system pre-warmed the process (`ActivePrewarm` in the
environment). Alternate the builds (off, on, off, on) rather than running one after the other:
phones drift 15 to 20 percent with heat. The benchmark app's probe records these marks.

## Related

- [How snapshots work](/architecture/snapshots)
- [The JS renderer](/guide/js-renderer)
- [Configuration](/reference/configuration)
- [Benchmarks](/benchmarks)
