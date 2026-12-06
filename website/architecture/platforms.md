---
aside: false
---

# Implementing a platform

Writing a library that supports Loom is a different job: see
[Supporting Loom in your library](/guide/compatibility/supporting-loom).

The renderer core has no iOS or Android code. It computes layout and emits ordered mount
operations; a _host_ turns them into native views and answers the few questions that need live
native state. This page is the contract for writing one. iOS and Android implement it today, and
`hosts/headless` implements it with no views at all.

## What a host provides

| Piece                | Header                                                  | Role                                                                        |
| -------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------- |
| `LoomHost`           | `loom/host/LoomHost.h`                                  | Mounting, per-node effects, live queries, the UI executor.                  |
| `LoomTextServices`   | `loom/text/LoomTextServices.h`                          | Text measurement and its optional capabilities.                             |
| `LoomPlatformTraits` | `loom/host/LoomPlatformTraits.h`                        | Data the core reads once: component names, policies, logging, thread setup. |
| Frame inputs         | `runtimescheduler/RuntimeSchedulerFrameCallbackScope.h` | Optional display-clock feeds.                                               |

Fabric's `UIManager` and `Scheduler` are constructed as without Loom and carry no Loom methods.

## Architecture

How a commit reaches native views. A host supplies the `LoomHost` box, the native events and
frame hooks on top, and the text services and traits at the bottom; everything else is the core.

<LoomDiagram name="architecture" />

With `loom.js=main` the JS thread is the UI thread, so the first two cards of the JS lane run
on the UI thread. `FrameClock::onFrame` and `FrameCallbackScope` feed the runtime scheduler,
`flushAnimationFrames` feeds `LoomBinding`, and `setSurfaceConstraints`, `setPointScaleFactor`
and `releaseSurface` are static calls on `LoomBinding`.

## Registering the host

Register one host in the UI manager's `ContextContainer` before the JS runtime installs the
binding:

```cpp
LoomHost::registerIn(*contextContainer, std::make_shared<MyHost>(...));
```

`registerIn` stores the host under `LoomHost::kContextKey` and installs `host->traits()`
process-wide. The binding reads the host and its text services once, when it is created. Creating
a binding with no host is a fatal error that names `registerIn`.

The container owns the host for the life of the instance. A host that refers to platform objects
holds them weakly or invalidates itself on teardown, and treats calls after teardown as no-ops.

### Startup for a third-party host

iOS and Android name their platform themselves. Any other host (desktop, embedded) does this at
startup, before the first surface:

1. `LoomHost::setJavaScriptOnUIThread(...)`: where JavaScript runs.
2. `LoomSettings::configurePlatform(kLoomPlatformDesktop)`: the desktop default column. It turns
   on `earlyCreate` (a large mount sends its creates before layout finishes) and `parallelText`
   (new paragraphs of a large commit are measured on several threads). Then apply the app's own
   overrides with `LoomSettings::set`. Without this call no platform is configured and both stay
   off.
3. `LoomHost::registerIn(...)` with traits that set `parallelFor`. Without `parallelFor`,
   `parallelText` does nothing. Set `liveReadsOnAnyThread` too if your live view state is
   thread-safe (see [Threads](#threads)).

## Threads

- **UI thread:** the one thread that owns native views and applies results. `uiExecutor()` posts
  to it.
- **Commit thread:** the thread a commit is computed on: the JS thread, or the Loom worker when it
  is enabled.

Any thread, and never blocking on the UI thread: `uiExecutor()` and the text services. Text is
measured on the commit thread only when `LoomTextServices::canMeasureOnWorker()` is true;
otherwise a commit that contains text is computed on the UI thread. Every other `LoomHost` method
is called on the UI thread. With the worker, effects recorded during a commit are replayed in
order on the UI thread together with that commit's result.

**Live reads.** `getScrollOffset` and `getViewLocationInSurface` answer from live native state.
By default a read from the JS thread posts to the UI thread and waits for the answer, so it waits
for whatever the UI thread is doing, such as drawing a large frame. Pressability makes these
reads on every press-in, once per scroll view above the pressed view. A host that keeps scroll
offsets and view locations under its own lock sets `LoomPlatformTraits::liveReadsOnAnyThread`.
The core then calls these two methods directly on the reading thread, concurrently with UI-thread
work, and treats an exception as "cannot answer". iOS and Android keep the default, because their view state
belongs to the main thread.

### A dedicated UI thread for thread-agnostic hosts

The UI thread is whatever thread `uiExecutor()` posts to and `isUIThread` recognizes. On iOS and
Android it has to be the platform main thread, because UIKit and Android views live there. A host
whose native view model is thread-agnostic (react-native-gpui, for example) can instead give Loom a dedicated thread of its own when
JavaScript runs on its own thread:

- `uiExecutor()` posts to that thread, and `isUIThread` returns true on it.
- `applyBatch` and the effects run there and update the view model. The platform main thread
  only draws the finished state.
- A worker result is then applied as soon as it is ready, instead of waiting for the platform's
  main thread to finish drawing a frame.

Keep the main thread when JavaScript runs on it (`loom.js=main`), since the JS thread is then the
UI thread.

### One commit

The same flow as a sequence, with the thread of each step. With `loom.js=main` the JS thread
is the UI thread; otherwise they differ and the UI thread never waits for JavaScript.

<LoomDiagram name="commit" />

Where the compute step runs: on the worker thread by default; on the calling thread when the
commit is small and the worker is idle (on the UI thread the result is then applied before the
call returns); on the UI thread for a synchronous commit, or when text cannot be measured off the
UI thread. In every case the effects are replayed on the UI thread, in order. A commit with many
new nodes may first deliver an `applyBatch` that carries only their creates, while the rest is
still being computed.

## `LoomHost`

Only `uiExecutor` and `applyBatch` are required; everything else defaults to doing nothing. A
minimal host:

```cpp
#include <react/renderer/loom/host/LoomHost.h>

using namespace facebook::react;

class MyHost : public LoomHost {
 public:
  // Post work to your UI thread: FIFO, never run inline on the caller's stack.
  std::function<void(std::function<void()>)> uiExecutor() override {
    return [this](std::function<void()> work) { ui_.post(std::move(work)); };
  }

  // One commit. Apply the phases in order; each phase lists indexes into `operations`.
  void applyBatch(SurfaceId surface, LoomMountBatch batch) override {
    for (size_t phase = 0; phase < LoomMountBatch::PhaseCount; phase++) {
      for (size_t i : batch.phaseOperationIndexes[phase]) {
        std::visit([&](auto& op) { apply(surface, op); }, batch.operations[i]);
      }
    }
  }

 private:
  void apply(SurfaceId, const DirectCreateOperation& op);   // make a view for op.componentName
  void apply(SurfaceId, const DirectInsertOperation& op);   // op.parentTag, op.tag, op.index
  void apply(SurfaceId, const DirectLayoutOperation& op);   // a frame in DIP, relative to the parent
  // ... one overload per DirectMountOperation alternative
  MyUIQueue ui_;
};

// Before the JS runtime installs the binding:
LoomHost::registerIn(*contextContainer, std::make_shared<MyHost>());
```

`hosts/headless/LoomHeadlessHost.cpp` is a complete host that records what it receives instead of
making views ([Starting from the headless host](#starting-from-the-headless-host)).

The full interface:

| Method                                                          | Called                                        | Meaning                                                                                                                                                                                                                                |
| --------------------------------------------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `uiExecutor()`                                                  | any thread                                    | Posts a function to the UI thread, FIFO, never inline on the caller's stack. An empty function means there is no separate UI thread.                                                                                                   |
| `applyBatch(surface, batch)`                                    | UI                                            | Applies one commit. The callee owns the batch. See below.                                                                                                                                                                              |
| `failSurface(surface, reason)`                                  | UI                                            | A commit failed part-way and the core stopped the surface.                                                                                                                                                                             |
| `updateViewProps(tag, props)`                                   | UI                                            | Applies flat changed props to a mounted view outside a batch: `setNativeProps` and animated paint.                                                                                                                                     |
| `updateViewPropsBatch(updates)`                                 | UI                                            | The same for several views at once: an animation frame's paint. The default calls `updateViewProps` per view; override it if each call crosses a language boundary.                                                                     |
| `registerEventTarget`, `unregisterEventTarget`                  | UI                                            | The JS instance handle for a node; retain it until unregistered.                                                                                                                                                                       |
| `unregisterEventTargets(surface, tags)`                         | UI                                            | Every event target an unmount or a surface teardown releases, in one call. The default calls `unregisterEventTarget` per tag; override it if a release is work on another thread, so an unmount becomes one task instead of thousands. |
| `dispatchEvent(...)`                                            | UI                                            | An event the core raised for a tag (layout events and similar); forward it to React's event dispatcher.                                                                                                                                |
| `updateComponentState(surface, tag, state)`                     | UI                                            | A component's own `State`, as Fabric's UpdateState mutation.                                                                                                                                                                           |
| `updateTextState(update)`                                       | UI                                            | The resolved text payload of a paragraph or text input (`LoomTextStateUpdate`).                                                                                                                                                        |
| `updateScrollContentBounds(...)`                                | UI                                            | A scroll view's content bounds and props, in DIP.                                                                                                                                                                                      |
| `dispatchCommand`, `sendAccessibilityEvent`, `setIsJSResponder` | UI                                            | `UIManager` operations addressed by tag.                                                                                                                                                                                               |
| `getScrollOffset(surface, tag)`                                 | UI, or any thread with `liveReadsOnAnyThread` | Live scroll position in DIP. Default `{0, 0}`.                                                                                                                                                                                         |
| `getViewLocationInSurface(surface, tag)`                        | UI, or any thread with `liveReadsOnAnyThread` | A mounted view's origin relative to its surface root, or `nullopt`.                                                                                                                                                                    |
| `getLiveReads(surface, scrollTags, locationTag)`                | UI, or any thread with `liveReadsOnAnyThread` | The scroll offsets of `scrollTags` and the origin of `locationTag` in one call, so a measurement crosses to the UI thread once. The default calls `getScrollOffset` and `getViewLocationInSurface`. |
| `textServices()`                                                | once                                          | The text engine, or null (text then uses an estimate).                                                                                                                                                                                 |
| `traits()`                                                      | once, in `registerIn`                         | See below.                                                                                                                                                                                                                             |
| `pooledViewCount()`                                             | UI                                            | Native views waiting in the platform's recycle pool, for `LoomPerformance` memory counters. Default 0.                                                                                                                                  |

## Props

Every props payload a host receives, in a batch or in `updateViewProps`, is a `LoomProps`
(`<react/renderer/loom/props/LoomProps.h>`): the props sorted by key id, shared and immutable. A key
is a `LoomPropKey`, a number. The props React Native's own components use have fixed ids
(`LoomKey::Opacity`, `LoomKey::Transform`, ...); any other name gets the next free id the first time
it is seen.

```cpp
for (const auto& entry : props) {
  switch (entry.key) {
    case LoomKey::Opacity:
      view.setAlpha(entry.value.asDouble());
      break;
    case LoomKey::Transform:
      if (const auto* transform = entry.value.transform()) {
        applyTransform(view, *transform); // parsed ops: translate, scale, rotate, ...
      }
      break;
    default:
      applyByName(view, LoomPropKeys::nameOf(entry.key), entry.value);
  }
}
```

A value is a `LoomValue`: null (a reset), bool, int, double, string, object, array, or a parsed
transform. Copying one never copies its contents. A host that wants a map calls
`props.toDynamic()` once at its boundary.

::: tip Think of a pharmacy shelf
A map is a pile of boxes you search by reading every label. `LoomProps` is a shelf where each
medicine has a numbered slot: the host goes straight to slot 84 for opacity.
:::

## The batch format

`applyBatch` receives a `LoomMountBatch`: a vector of typed operations plus, in
`phaseOperationIndexes`, the same operations grouped by phase, each phase in emission order. Apply
the phases in this order:

1. **CreateAndProps.** `DirectCreateOperation` (tag, layoutable, componentName, props, optional
   `parsedProps`) and `DirectUpdatePropsOperation` (tag, props, optional `parsedProps`). `props` is
   the whole prop set on create and the changed keys on update, with resets as explicit nulls;
   which components receive diffs is a trait. `parsedProps` is set only for components with their
   own `ComponentDescriptor`; a host that builds `Props` objects uses it instead of re-parsing.

   Props are `LoomProps` ([Props](#props)), not maps.
2. **Removes.** `DirectRemoveOperation` (parentTag, tag, index): detach, but keep the view alive
   until a delete.
3. **Inserts.** `DirectInsertOperation` (parentTag, tag, index).
4. **Padding.** `DirectPaddingOperation` and `DirectOverflowInsetOperation` (tag, insets as
   left, top, right, bottom in DIP).
5. **Layout.** `DirectLayoutOperation` (tag, parentTag, displayType, layoutDirection, x, y, width,
   height): the frame in DIP relative to the parent.
6. **Deletes.** `DirectDeleteOperation` (tag): destroy the view.

Other fields: `instructionCount` and `objectCount` size a host's own encoding;
`requiresTagReplacement` is deprecated and always false (a view replaced under the same tag has
its remove and delete ordered before its create in `CreateAndProps`, so no host needs a pre-pass); `animationFrame` marks a batch produced by an
animation lane rather than a React commit, whose resized text must be drawn in the same frame.
The `componentName` in a create is the node's _host name_ (see the component table).

A new view gets five operations by default: create, insert, padding, overflow inset and layout.
Early creates (`earlyCreate`) move the creates into an earlier batch but add no operations. Two
opt-in traits change the format for hosts that want it. The defaults keep exactly the operations
above, which iOS, Android and libraries rely on.

- **`insertsCarryInitialLayout`:** for a view created in the batch, the insert carries its first
  frame (`DirectInsertOperation::hasLayout`, then `displayType`, `layoutDirection`, `x`, `y`,
  `width` and `height`), and no Layout operation follows for it. Its padding and overflow insets
  are sent only when non-zero. A mount then costs two operations per view, as Fabric's create
  and insert mutations do. For a 2,000-cell grid this cut a mount from 20,005 operations to
  10,002, with identical frames.
- **`removesSubtreeRootOnly`:** an unmount emits a remove only for the subtree root, from its
  surviving parent, instead of one for every edge inside the subtree, as Fabric also does. The
  host detaches a deleted view's children itself. A descendant that moves out of the removed
  subtree in the same batch still gets its remove.

## Traits

`LoomPlatformTraits` is filled once and read through `LoomPlatformTraits::current()`. Every field is
data or a function pointer, so a read is a load. The defaults are the generic host.

| Field                                                         | Meaning                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `components`                                                  | The component vocabulary: roles (box, paragraph, nested text, raw text, generic state wrapper, intrinsic measurement, core-rendered), React-to-host names, `getTagName` names, the host name of text leaves. Default: Fabric names with identity host names. `loomViewManagerComponentTable()` is the ViewManager-style vocabulary iOS and Android share. |
| `sendsPropDiffs(hostName)`                                    | Whether updates of that component carry only changed keys. Null: never.                                                                                                                                                                                                                                                                                   |
| `republishTextStateOnResize`                                  | Text is drawn in the state's content size, so a resize republishes it.                                                                                                                                                                                                                                                                                    |
| `hasPreparedTextLayout`                                       | `prepareTextForMount` returns a layout the host draws from. Without it the core publishes the content box with the text state.                                                                                                                                                                                                                            |
| `parallelFor`                                                 | Runs `body(0..n-1)`, possibly in parallel. Null: no speculative text measurement, so the `parallelText` setting does nothing.                                                                                                                                                                                                                             |
| `liveReadsOnAnyThread`                                        | `getScrollOffset` and `getViewLocationInSurface` are thread-safe; JS-thread reads call them directly instead of waiting for the UI thread.                                                                                                                                                                                                                |
| `insertsCarryInitialLayout`                                   | Opt-in: a new view's first frame rides on its insert (see the batch format).                                                                                                                                                                                                                                                                              |
| `removesSubtreeRootOnly`                                      | Opt-in: an unmount removes only the subtree root (see the batch format).                                                                                                                                                                                                                                                                                  |
| `log`                                                         | Receives every formatted log and profile line. Null: stderr.                                                                                                                                                                                                                                                                                              |
| `profileWorker`                                               | Enables profile lines and timing.                                                                                                                                                                                                                                                                                                                         |
| `isUIThread`                                                  | True on the thread that owns views. Null: always true.                                                                                                                                                                                                                                                                                                    |
| `workerStackSize`, `workerThreadName`, `setCurrentThreadName` | Worker thread setup. Zero stack: the platform default.                                                                                                                                                                                                                                                                                                    |
| `withWorkerScope`                                             | Wraps each worker job, for hosts that must attach the thread to a managed runtime.                                                                                                                                                                                                                                                                        |
| `runtime`                                                     | Hooks for the runtime-scheduler layer: `readIntSetting(name, fallback)` and `postDelayed(task, delayNanos)`.                                                                                                                                                                                                                                              |

Install the traits before the first surface starts; they are process-wide.

## Text

`LoomHost::textServices()` returns a `LoomTextServices`. Only `measureText` is required.

| Method                                                        | Default                                       |
| ------------------------------------------------------------- | --------------------------------------------- |
| `measureText(surface, string, paragraphAttributes, min, max)` | required; `nullopt` falls back to an estimate |
| `canMeasureOnWorker()`                                        | false                                         |
| `parseTextAttributes(...)`                                    | returns the inherited attributes unchanged    |
| `prepareText`, `prepareTextForMount`                          | invalid (no prepared layout)                  |

A host that only has React Native's `TextLayoutManager` uses `LoomTextLayoutManagerServices`
(`loom/text/LoomTextLayoutManagerServices.h`, included by hosts, never by the core):

- `measureText` is `TextLayoutManager::measure`, with the point scale factor the host passes to
  `setPointScaleFactor`.
- `parseTextAttributes` is React Native's own props classes. The React name goes through
  `componentNameByReactViewName`; `Paragraph` is parsed as `ParagraphProps` and nested `Text` as
  `TextProps`, whose `BaseTextProps` conversion produces the `TextAttributes`. This is what the
  shadow-tree path builds. Other components carry no attributes.
- Off-UI measurement is a constructor option.

Subclass it to keep the default parser and override only what the platform does differently: iOS
sets the font-size multiplier before parsing, and both iOS and Android override measurement and
prepared layout.

## Input from the host

Static entry points on `LoomBinding`, called by the host:

- `setSurfaceConstraints`, `setPointScaleFactor`: viewport and density.
- `releaseSurface`: the host dropped a surface.
- `recordNativeProps`, `recordNativePaintProps`, `recordAnimationProps`: native and animation
  backend prop writes.
- `dispatchComponentState`: a native state update for a node.

Native events go through `LoomEventManager`.

## Frame hooks

All optional. Without them the scheduler uses fixed time slices and commits land as they complete.

- **`FrameClock::onFrame(frameTimeNanos)`**, once per display frame, with the frame's start time on
  the `steady_clock` epoch. Lets React's time slicing leave room for the frame.
- **`FrameCallbackScope`**, constructed on the UI thread around animation-phase callbacks
  (requestAnimationFrame and timer delivery) when JS shares that thread (`loom.js=main`). On
  exit it runs the event loop that was requested inside it and applies the commits before the frame
  is drawn.
- **`LoomBinding::flushAnimationFrames()`**, the before-frame hook, called on the UI thread just
  before the frame's mount dispatch. The runtime scheduler also calls it at the end of every JS
  task.
- In return the scheduler may call `runtime.postDelayed`.

What each host drives today:

| Host     | `FrameClock`                 | `FrameCallbackScope`          | Before-frame hook                     |
| -------- | ---------------------------- | ----------------------------- | ------------------------------------- |
| Android  | Choreographer frame callback | Choreographer animation phase | Frame callback, before mount dispatch |
| iOS      | `CADisplayLink`              | none                          | end-of-task listener only             |
| headless | none                         | none                          | end-of-task listener only             |

## First-screen snapshots

Snapshots ([Snapshots](/architecture/snapshots)) need four things from a host; none is part of
`LoomHost`, and a host that does none of them simply never replays (a launch is normal):

| Piece            | What the host does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Store            | Before the first surface, call `LoomSnapshotStore::shared()`: `setDirectory` (a private, persistent directory, e.g. `loom-snapshots` under the app's files or caches directory), `setEnv` with a `LoomSnapshotEnv` (app version, color scheme, locale, font scale, window width and height in dp; a snapshot is used only when all match) and `setLaunchKey` (the route this launch leads to, `"default"` when the app has one launch screen). Android also calls `preload` early so the file is parsed before the replay needs it |
| Setting          | Read `snapshot` and `snapshotTrace` like the other settings, so a launch with snapshots off pays nothing                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Replay           | When a surface starts, before JavaScript has loaded, call `LoomBinding::startSnapshotReplay(uiManager, surfaceId)`. The replay arrives through the normal `applyBatch` with the surface root tag, so the host mounts it like any batch. A surface that started before its binding existed is replayed when the binding is installed. The host may mount in time-boxed slices to keep the main thread free (iOS does, 4 ms per slice)                                                                                               |
| First-frame hook | After the last replayed batch is applied and drawn, tell the app once per process that the first replayed frame is on screen, so a native splash can hide. Android: `LoomSnapshotEvents.addFirstFrameListener` fires after the next frame callback; iOS: the `LoomSnapshotFirstFrame` notification, posted in the Core Animation commit that shows the tree                                                                                                                                                                        |

Capture needs no host code: the core exports the tree after layout and the host's `applyBatch`
already has everything a replay recreates.

## Build switches

`LOOM_RENDERER`, `LOOM_WORKER` and `LOOM_PROFILE` select the renderer, the worker
thread and profiling. Where JavaScript runs is not a build switch: it is `loom.js`, or
`LoomHost::setJavaScriptOnUIThread` for a custom host. `RN_JANK_REPORTER=1` turns on the debug
main-thread jank reporter; its settings come from `runtime.readIntSetting`.

## Starting from the headless host

`hosts/headless` is a complete host with no platform code, built on the core's generic defaults
(`platform/cxx`):

- `LoomHeadlessHost` records every batch, event, command, prop write and text state, readable with
  `takeBatches()` and the other `take…()` calls.
- `LoomHeadlessTextServices` measures deterministically: a fixed width per character and height per
  line, wrapping inside the maximum width, with `maximumNumberOfLines` honored.
- `uiExecutor()` runs work inline (`Executor::Inline`) or queues it until `drainUIQueue()`
  (`Executor::Queued`). Use `Queued` when the worker is on, so results are applied on the thread
  that owns the host.

To start a new platform, copy it and replace one thing at a time:

1. Keep the default traits and Fabric component names. Replace `applyBatch` with code that applies
   the six phases to your view tree.
2. Return a real `uiExecutor()` and set `traits.isUIThread`.
3. Return `LoomTextLayoutManagerServices` once your platform has a `TextLayoutManager`.
4. Fill the remaining effects, then the live queries.
5. Add a traits fill only for what differs: a ViewManager-style vocabulary, prop diffs, logging,
   worker thread setup.
6. Feed `FrameClock` and the before-frame hook if you have a display clock.

### Building the core on a desktop

```sh
cmake -S packages/react-native-loom/hosts/headless -B build/loom-core \
      -DLOOM_REACT_NATIVE_DIR=<app>/node_modules/.loom/react-native
cmake --build build/loom-core --target loom-core-headless-tests loom-core-tests
ctest --test-dir build/loom-core
```

`LOOM_REACT_NATIVE_DIR` is a tree produced by `loom materialize`; re-run it after changing
`packages/react-native-loom/src`. React Native's own CMakeLists build the `ReactCommon` libraries,
selecting `platform/cxx` when `ANDROID` is not set. folly, glog, fmt, double-conversion, fast_float
and Boost are fetched at the versions the materialized tree pins, with React Native's third-party
CMakeLists (`-DLOOM_USE_SYSTEM_DEPS=ON` uses system packages instead). `loom-core-tests` runs the
renderer and worker suites; `loom-core-headless-tests` runs the host and a binding test that
commits through a registered host with no `UIManagerDelegate`.
