# Supporting Loom in your library

Most libraries work on Loom unchanged ([Supported libraries](/guide/compatibility/libraries)). A library that
reaches into the renderer, to animate props from native code, read layout or react to a commit,
can do better than the compatibility layer: with `LOOM_RENDERER` defined it talks to Loom directly
through `<react/loom/Loom.h>`, and the same codebase keeps its Fabric path for stock React Native.

This guide walks through `examples/loom-example-library`, a small library that supports both
renderers on Android and iOS from one C++ file. It is linked into `apps/loom-test-app` and shown
on the `example` screen, and into `apps/loom-bench-app`, whose `anim-loom-api` screen runs its
animation driver.

## What the example does

One C++ TurboModule, `LoomExample`, with six methods:

- `renderer()`: which renderer answered: `'loom'` or `'fabric'`
- `measure(tag)`: the node's frame in its surface, from the renderer's layout
- `setOpacity(tag, opacity)`: write a prop of a node from native code
- `frames()`: how many frames (Loom) or mounts (Fabric) the renderer reported
- `animate(tags)`: animate views from C++ every frame, with no JavaScript
- `stopAnimating()`: stop that animation

## 1. Detect Loom

Stock React Native has no Loom header, so test for it first:

```cpp
#if __has_include(<react/renderer/LoomConfig.h>)
#include <react/renderer/LoomConfig.h>
#endif

#if defined(LOOM_RENDERER) && LOOM_RENDERER
#include <react/loom/Loom.h>
static_assert(LOOM_API_VERSION >= 3, "needs Loom API 3");
#else
// Fabric
#endif
```

- `LOOM_RENDERER` is `1` only in Loom builds. A Loom build with `loom.renderer=false` defines it as
  `0`; stock React Native defines nothing and has no `LoomConfig.h`, so the Fabric branch is taken.
- `LOOM_API_VERSION` is the version of Loom's own API (not of React Native). A library compiles
  against the version it needs and checks `LOOM_API_VERSION >= n`. See [Versioning](#_10-versioning).
- The header is the same in the prebuilt and in a source build. Android publishes it through the
  `ReactAndroid::reactnative` prefab module (`include/react/renderer/LoomConfig.h` and
  `include/react/loom/Loom.h`); iOS ships both in the headers xcframework and in the `React-Fabric`
  pod.

## 2. Build setup

Nothing Loom-specific is needed beyond what a library using React Native's C++ already has.

**Android.** Link the prefab modules as for any library:

```cmake
find_package(ReactAndroid REQUIRED CONFIG)
find_package(fbjni REQUIRED CONFIG)
add_library(loomexample SHARED OnLoad.cpp ../../../../cpp/LoomExample.cpp)
target_link_libraries(loomexample ReactAndroid::reactnative ReactAndroid::jsi fbjni::fbjni android log)
```

Enable `prefab true` in `build.gradle`. The app resolves `com.facebook.react:react-android` to
Loom's artifact (`loom.settings.gradle`), so the same `find_package` finds Loom's headers.

**iOS.** `install_modules_dependencies(s)` in the podspec is enough: the React pods that carry the
headers are Loom's when the app uses Loom.

**One module, both platforms.** The example registers its C++ TurboModule in React Native's global
C++ module map, which both platforms' TurboModule managers consult: from `JNI_OnLoad` on Android
(`LoomExamplePackage` only loads the library) and from `+load` on iOS
(`ios/LoomExampleRegistration.mm`).

## 3. The `#if LOOM_RENDERER` split

The two backends have the same shape, so the rest of the module does not know which one it runs.

::: code-group

```cpp [Loom]
class Backend {
 public:
  explicit Backend(loom::Runtime runtime) : runtime_(std::move(runtime)) {
    // runs on the UI thread right after a frame's batch was applied
    subscription_ = runtime_.onFrameApplied(
        [this](const loom::FrameInfo&) { frames_.fetch_add(1); });
  }

  static std::unique_ptr<Backend> create(jsi::Runtime& rt) {
    auto runtime = loom::Runtime::from(rt);
    return runtime ? std::make_unique<Backend>(*runtime) : nullptr;
  }

  // the frame in the surface, from Loom's layout
  std::optional<Rect> measure(Tag tag) const {
    if (auto surfaceId = surfaceOf(tag)) {
      // called from JS: a synced read includes the commits this thread already made
      if (auto metrics = runtime_.synced().layoutRelativeTo(*surfaceId, tag, std::nullopt)) {
        return metrics->frame;
      }
    }
    return std::nullopt;
  }

  // the animation lane: Loom's typed props, no clone, no commit, no JS, nothing converted
  bool setOpacity(Tag tag, double opacity) const {
    auto surfaceId = surfaceOf(tag);
    if (!surfaceId) return false;
    loom::Props props;
    props.set(loom::Key::Opacity, opacity);
    runtime_.updateAnimatedProps(*surfaceId, tag, std::move(props));
    return true;
  }
  // ...
};
```

```cpp [Fabric]
class Backend : public UIManagerMountHook {
 public:
  explicit Backend(UIManager& uiManager) : uiManager_(&uiManager) {
    uiManager_->registerMountHook(*this);
  }

  static std::unique_ptr<Backend> create(jsi::Runtime& rt) {
    auto binding = UIManagerBinding::getBinding(rt);
    return binding ? std::make_unique<Backend>(binding->getUIManager()) : nullptr;
  }

  void shadowTreeDidMount(const RootShadowNode::Shared&, HighResTimeStamp) noexcept override {
    frames_.fetch_add(1);
  }

  // walk the shadow tree of every surface
  std::optional<Rect> measure(Tag tag) const {
    std::optional<Rect> frame;
    uiManager_->getShadowTreeRegistry().enumerate([&](const ShadowTree& tree, bool& stop) {
      auto root = tree.getCurrentRevision().rootShadowNode;
      if (auto node = find(*root, tag)) {
        frame = LayoutableShadowNode::computeRelativeLayoutMetrics(
                    node->getFamily(), *root, {}).frame;
        stop = true;
      }
    });
    return frame;
  }

  // clone the node with new props and commit the tree
  bool setOpacity(Tag tag, double opacity) const { /* ShadowTree::commit with cloneTree */ }
  // ...
};
```

:::

Everything else, the TurboModule, its methods and the platform glue, is shared. See
`examples/loom-example-library/cpp/LoomExample.cpp`.

## 4. How Loom differs from Fabric

| Concept    | Loom                                                                      | Fabric                                  |
| ---------- | ------------------------------------------------------------------------- | --------------------------------------- |
| Surface    | one root; owns a node tree, a Yoga tree and a mount queue                 | `ShadowTree` / `SurfaceHandler`         |
| Node       | retained and mutable, identified by `Tag`; props are a merged dictionary  | a new immutable `ShadowNode` per commit |
| Frame      | a surface's layout result, applied to views as one batch on the UI thread | a `MountingTransaction`                 |
| Prop write | write to the node by `Tag`; layout runs only if a prop needs it           | clone and commit                        |

Loom does not clone a tree to change a prop. A library holding a `Tag` writes the prop to the node.

The whole API in one sketch:

```cpp
using namespace facebook::react;

auto runtime = loom::Runtime::from(jsRuntime);       // std::nullopt when the app doesn't run Loom
if (!runtime) return;                                 // → take your Fabric path

auto surface = runtime->surfaceOf(tag);              // which surface the node is on

// Reads: latest() never blocks; synced() waits until JS's own commits are applied
auto frame = runtime->latest().layout(*surface, tag);        // UI thread
auto props = runtime->synced().props(*surface, tag);         // JS thread: sees what JS just wrote

// Writes: three lanes, each taking Loom's typed props (or a folly::dynamic, converted at the call)
loom::Props props;
props.set(loom::Key::Opacity, 0.5);
runtime->updateProps(*surface, tag, props);          // like a React commit
runtime->updateAnimatedProps(*surface, tag, props);  // per frame, no commit
runtime->updateAnimatedFrame(*surface, views);       // a whole frame: views is [(tag, props)], one host call
runtime->updateNativeProps(*surface, tag, props);    // like setNativeProps
auto typed = runtime->latest().typedProps(*surface, tag);    // the node's props, shared, no copy

// Frames: subscriptions unsubscribe when the handle is destroyed
auto sub = runtime->onFrameApplied([](const loom::FrameInfo& frame) { /* UI thread, after a batch */ });
runtime->beforeNextFrame(*surface, [] { /* UI thread, before this surface's next batch */ });
```

::: tip Think of a shared notebook
Fabric hands you a photocopy of the page for every change: you edit the copy and hand it back. Loom
has one notebook, and each line has a number (the `Tag`), so you write on the line directly.
`latest()` is reading over someone's shoulder, which is instant but may miss the sentence they're
writing. `synced()` waits until they put the pen down.
:::

The details (all in `facebook::react::loom`, value types are React Native's own):

- **Entry:** `Runtime::from(jsi::Runtime&)` on the JS thread, or `Runtime::from(const ContextContainer&)`
  anywhere you have the container. Both return `std::nullopt` when the app does not run Loom. A
  `Runtime` belongs to one React instance: tags are unique only within an instance, and every call
  is answered by that instance alone (two React hosts in one app never see each other's nodes).
- **Surfaces:** `forEachSurface`, `surfaceOf(tag)` (the surface the node is mounted on; `synced().surfaceOf(tag)` also finds a node JavaScript just created).
- **Reads, two explicit modes:**
  - `runtime.latest()` never blocks, on any thread. It answers from the latest computed commit and
    returns `std::nullopt` while a commit is being computed at that instant (try again next frame).
    Use it on the UI thread.
  - `runtime.synced()` first waits until every commit submitted before the call has been applied,
    so JavaScript reads its own writes. On the UI thread it returns `std::nullopt` (use
    `latest()`), except with `loom.js=main`, where the UI thread is the JS thread and applies the
    pending commits itself before reading.
  - Both offer `surfaceSize`, `hasNode`, `props`, `typedProps`, `layout`, `layoutRelativeTo`,
    `componentName`, `children` and `parent`, each returning `std::optional`. Inside an `onLayoutCommitted` listener
    both read the commit being reported, at once.
- **Prop writes, three lanes:** `updateProps` (the JS lane, like a React commit),
  `updateAnimatedProps` (the animation lane, coalesced per frame; a layout prop makes Loom lay the
  node out; it also takes React Native's `AnimatedPropBag`, converted value by value), `updateNativeProps(surfaceId, tag, props)` (paint props are applied to the view and
  remembered so the next commit does not undo it; layout props apply once, like the animation lane, so a later React
  commit that sends the same key replaces them). It returns `false` when the surface has no such node, and it accepts a
  node a submitted commit created that is not mounted yet. Writes of one UI frame are laid out together, in one pass and
  one batch.
- **Native-measured size:** when a view's size comes from native code (a native tree laid out on the UI thread),
  `setMeasuredSize(surfaceId, tag, {width, height, minWidth})` keeps it on the node, apart from the style and React's props:
  a commit that sends the same key does not replace it, and an axis left unset follows the style. An empty size clears
  it. `setInitialMeasuredSize(componentName, provider)` supplies a starting size from the props when a node of that
  component is created, so the first layout is already right (what `adopt()` does under Fabric).
  `setInitialMeasuredSizeTyped` hands the provider Loom's typed props instead of a `folly::dynamic`, so no props map is
  built for each created node.
- **Frames:** `onFrameApplied` (UI thread), `onLayoutCommitted` (commit thread),
  `beforeNextFrame(surfaceId, callback)` (runs on the UI thread right before that surface's next
  batch). Subscriptions are RAII: destroying the handle unsubscribes.
- **Native state:** `updateState` for components with their own descriptor and state.
- **Settings:** `setting(LoomSettingId)`.

## 5. Typed props

Every prop write and read has two forms. `folly::dynamic` is React Native's: convenient, and converted
at the call (a map of strings each time). `loom::Props` is Loom's own form, the one its renderer, lanes
and platform hosts use end to end, so nothing is converted anywhere between your call and the view. Use
it on hot paths: every frame, every list cell.

```cpp
using namespace facebook::react;

loom::Props props;
props.set(loom::Key::Opacity, 0.5);                         // React Native's props: fixed ids
static const auto kMyProp = loom::PropKeys::idOf("myProp");  // any other name: look the id up once
props.set(kMyProp, "on");

auto* transform = new loom::PropTransform();                 // a parsed transform
transform->operations.push_back(
    {loom::PropTransform::Op::TranslateX, loom::PropTransform::Unit::Number, 0, 12});
props.set(loom::Key::Transform, loom::PropValue::adopt(transform));

runtime->updateAnimatedProps(surfaceId, tag, props);
```

- **Keys** are small ids. React Native's props have fixed ones (`loom::Key::Opacity`, `Key::Width`,
  `Key::Transform`, ...); any other name gets an id the first time `PropKeys::idOf` sees it, the same
  for the life of the process. Look it up once and keep it.
- **Values** take the form the same JS prop takes: numbers, strings (`"50%"`, `"auto"`), colors as
  processed ints, objects, arrays, a parsed transform. `nullptr` resets the prop. A value is 16 bytes;
  strings, objects and transforms are shared, never copied.
- **`style` is never nested:** its keys are top level, as React's props are after Loom reads them
  (`Props::hoisted` does that for a `folly::dynamic` or a JS object).
- **Sharing:** a `Props` is copy-on-write. Passing it costs a reference count. A writer that changes
  the same keys every frame can keep its `Props` and write the values in place (`mutableEntries()`,
  or `assignValues(next)`): once the frame that carried it is done, the list is yours alone again and
  nothing is allocated.
- **A whole frame at once:** an animation driver that moves many views calls
  `updateAnimatedFrame(surfaceId, frame)` with every view's `(tag, Props)`. Paint-only writes reach the
  views in one host call, the same path React Native's own animations take on Loom; keep one `Props` per
  view and write the new values into it each frame, and a running animation allocates nothing. The
  example library's `animate()` is a complete driver (`examples/loom-example-library/cpp/LoomExample.cpp`).
  See [Animating from C++](#_6-animating-from-c).
- **React Native's bag still works:** `updateAnimatedProps(AnimatedPropBag)` reads a bag's typed props
  value by value (layout props included), its `rawProps` in place, and a `loomProps` member as it is.
  Only a prop with no direct form (filter, box shadow, cursor, the layout enums) goes through React
  Native's serializer.

The same holds for animation libraries that use React Native's animation backend instead of this API:
C++ Animated writes typed props, and Reanimated's frames are read from its JS objects directly.

## 6. Animating from C++

An animation driver needs a frame clock and a way to write each frame. Both renderers take the clock
from React Native's animation backend: `start(callback)` calls it once per frame on the UI thread,
and `stop(callback)` ends it. On Loom the callback writes the frame through
`updateAnimatedFrame` and returns no mutations. On Fabric it returns the frame as React Native's
typed `AnimatedProps` for the backend to apply.

::: code-group

```cpp [Loom]
// Set up once: one typed Props per view, kept for the life of the animation.
std::map<SurfaceId, std::vector<std::pair<Tag, loom::Props>>> surfaces;
for (auto tag : tags) {
  loom::Props props;
  props.set(loom::Key::Opacity, 1.0);
  auto* transform = new loom::PropTransform();
  transform->operations.push_back(
      {loom::PropTransform::Op::TranslateX, loom::PropTransform::Unit::Number, 0, 0});
  props.set(loom::Key::Transform, loom::PropValue::adopt(transform));
  surfaces[*runtime.surfaceOf(tag)].emplace_back(tag, std::move(props));
}

// Every frame: write the new values in place, then send each surface's frame in one call.
callback_ = backend->start([this, runtime](AnimationTimestamp now) {
  for (auto& [surfaceId, views] : surfaces) {
    for (auto& [tag, props] : views) {
      for (auto& entry : props.mutableEntries()) {        // no copy: the list is the driver's alone
        if (entry.key == loom::Key::Opacity) {
          entry.value = opacityAt(tag, now);
        } else if (auto* transform = entry.value.uniqueTransform()) {
          transform->operations[0].value = translateXAt(tag, now);
        } else {                                          // still shared: a fresh transform
          entry.value = loom::PropValue::adopt(translateXTransform(translateXAt(tag, now)));
        }
      }
    }
    runtime.updateAnimatedFrame(surfaceId, views);
  }
  return AnimationMutations{};
});
```

```cpp [Fabric]
callback_ = backend->start([views](AnimationTimestamp now) {
  AnimationMutations mutations;
  for (const auto& [tag, family] : *views) {
    AnimatedProps props;
    props.props.push_back(std::make_unique<AnimatedProp<Float>>(OPACITY, opacityAt(tag, now)));
    props.props.push_back(std::make_unique<AnimatedProp<Transform>>(
        TRANSFORM, Transform::Translate(translateXAt(tag, now), 0, 0)));
    mutations.batch.push_back(AnimationMutation{tag, family, std::move(props), false});
  }
  return mutations;
});
```

:::

- **The backend:** `UIManagerBinding::getBinding(rt)->getUIManager().unstable_getAnimationBackend()`.
  React Native without Loom has it only when its shared animation backend is enabled; without it,
  `animate()` returns `false`.
- **Nothing is allocated per frame.** `mutableEntries()` and `uniqueTransform()` hand back the
  driver's own values once the previous frame was applied. If a frame still holds them, the write
  makes a fresh value, and the driver's list is its own again from the next frame on.
- **Paint and layout:** paint-only writes to mounted views reach the views in one host call per
  frame. A layout prop, a text node or a view not mounted yet takes the animation lane, as
  `updateAnimatedProps` would, so the same driver can animate `width` or `top`.

The complete driver, including the easing, `stopAnimating()` and stopping in the destructor, is
`examples/loom-example-library/cpp/LoomExample.cpp`.

## 7. Native values

Loom's native values (scroll offsets, pans, `source.speed.mul(2)`) are numbers the UI thread evaluates every frame.
A library can take part in both directions. This needs `LOOM_API_VERSION >= 4`.

**A prop of your view follows a value, with nothing to do.** An app writes
`<YourView progress={scroll.y.interpolate([0, 300], [0, 1])} />` and Loom evaluates the expression each frame and
delivers the number to your view as a prop update, the way a React render would. Your view needs no change. Read
the prop as you always did; do not assume it only changes on renders.

Everything here belongs to a `loom::Runtime`, the Loom renderer of one React instance. Get it where you get it for
the rest of the API (`Runtime::from(rt)` on the JS thread, or from the instance's `ContextContainer` in your module's
provider). What you create ends with that instance: when the renderer is torn down (a reload, the app closing) your
sources, hooks, observers and bindings are released and a handle you still hold does nothing. A new instance starts
empty, so create them again from its `Runtime`.

**Publish a value.** Create a source, name it `vendor.library.thing`, and write to it from any thread. An app binds
props to it in JavaScript with `createSource(name, channels)` (the same name is the same source):

```cpp
auto level = loom::Source::create(runtime, "acme.audio.level", 2);  // two channels; nullopt if the name has another count
level->set(0, rms);                                                 // any thread, cheap when nothing reads it
level->set({rms, peak});                                            // or several channels at once
```

A name is one source within the instance, and its channel count is part of the name: asking for `acme.audio.level`
with another count fails (`nullopt` in C++, an error in JavaScript) instead of silently sharing one. Use the
`vendor.library.thing` form so two libraries never meet.

**Read a value.** For anything that is not a view prop (a camera, a scene parameter), take the value in JavaScript
with `toSpec(value)`, pass it to your native module as data, and compile it once:

```cpp
auto expression = loom::Expression::compile(runtime, spec);  // nullopt when the spec is malformed, newer or unknown
// on your own frame loop, any thread:
camera.yaw = expression->value();
expression->inputs();                               // the (source id, channel) pairs it reads
```

`timing` and `spring` in the expression give their target: you have no Loom frame to follow them over, so smooth
inside your own loop if you need it. A spec is versioned (`{v: 1, e: expression}`): one from a newer Loom, or with a
node this Loom does not know, does not compile, so check the result. A library written for Fabric alone keeps working:
its props only get a number now and then. In JavaScript, `isNativeValue(value)` is false without the Loom renderer, so
a library can use its own animation path there.

**Hear changes.** `observe` calls you only when the value changes, until the returned handle is destroyed. By default
it runs on the thread that changed the input, at once. Pass `loom::Thread::UI` to run it on the UI thread in its next
frame instead, in the order the changes happened. It works on a channel and on an expression:

```cpp
auto sub = level->observe(0, [](double rms) { meter.setLevel(rms); });
auto watch = expression->observe([](double yaw) { camera.setYaw(yaw); }, loom::Thread::UI);
```

**Run only while wanted.** A sensor or a decoder should not run for nobody. `onDemand` calls you with `true` when
something starts reading the source (a bound prop, an observer, a compiled expression) and with `false` when
nothing does. Loom's own keyboard tracking and the device's motion sensors work this way: they run while a bound
style, a watch or a `paint` reads them. `onDemand` also takes `loom::Thread::UI`.

```cpp
auto demand = level->onDemand([](bool wanted) { wanted ? microphone.start() : microphone.stop(); });
```

**Let a value settle.** `settle` moves a channel by itself, in Loom's frame loop, as a spring from a velocity to a
rest point, or to the nearest of several. Publishing a new value stops it. A pan's release is built from this.

```cpp
level->settle(0, {.velocity = v, .snap = {0, 100, 200}});
level->halt(0);
```

**Bind a view of your own.** `loom::Binding` binds a view's props to expressions, so Loom writes them every time an
input changes: paint in the UI frame, layout lengths and any other prop through a props patch, `transform` operations
in the same frame. A view can have several bindings (JavaScript's style bindings, yours, another library's) and they
work together. For a prop two of them bind, the most recently created one wins, and when it is destroyed the next one
takes the prop over at once. `transform` operations merge by name the same way. Destroying your handle removes only your
binding.

```cpp
auto binding = loom::Binding::bind(runtime, tag, {{"opacity", *fade}}, {{"translateY", *lift}});
```

**Values that are not numbers.** A native value is a number, and that is what keeps it cheap. For a string, a
boolean, an array or an object, a library uses a typed source and a typed expression, a separate path that does not
touch the number one. A `ValueSource` holds a `LoomValue` (Loom's prop value: scalars inline, strings and objects shared) in each channel; a `ValueExpression` is a node, `["value",
sourceId, channel]`, `["const", literal]` or `["pick", numericExpression, [node, ...]]`, where a number (a scroll offset, a
`Source` channel) chooses among typed values.

```cpp
auto label = loom::ValueSource::create(runtime, "acme.player.title", 1);  // typed: a name is numeric or typed, never both
label->set(0, "Now playing");                                             // any thread; an equal value is not an update
auto shown = loom::ValueExpression::compile(runtime, folly::dynamic::array(
    "pick", folly::dynamic::array("source", progress->id(), 0),
    folly::dynamic::array(folly::dynamic::array("const", "Loading"), folly::dynamic::array("value", label->id(), 0))));
shown->value();                                                            // "Loading", then the title once progress >= 1
auto sub = shown->observe([](const LoomValue& text) { title.setText(text.getString()); });
auto binding = loom::Binding::bindValues(runtime, tag, {{"display", *shown}});  // writes the prop now and on each change
```

`onDemand` and `observe` (with `loom::Thread::UI`) work as for numbers. Typed bindings are independent of the numeric
ones, so do not bind one key both ways. JavaScript cannot build a typed expression yet, so a library that wants a typed
value in JavaScript exposes it through its own module.

**A source per view.** Scroll offsets, pans and pinches are kinds of source: each view that wants one produces its
own, and the platform's recognizers start only for views that do. A library defines kinds the same way. In
JavaScript, `defineSourceKind(name, {channels, prop})` gives the app `kind.create()` and `kind.use()`, and the source
goes in `prop` of your view. In C++ you hear about it:

```cpp
auto kind = loom::SourceKind::define(runtime, "acme.video", 2, {
  .attach = [](Tag tag, loom::Source source) { /* hop to the main thread; publish time and duration into source */ },
  .detach = [](Tag tag) { /* stop */ },
});  // keep `kind` for as long as the library lives
```

`attach` and `detach` run on the JavaScript thread. Set `.thread = loom::Thread::UI` in the hooks to run them on the UI
thread in its next frame, where you can find the view by its tag and touch it. A kind defined after views already
produce it hears about those views at once. Names starting with `loom.` are Loom's own.

Sources are found by name within the instance; the name is the contract, so choose it once and keep it.

The example library publishes a source from a C++ thread (`publishSine`) and reads an expression back
(`readExpression`); see `examples/loom-example-library/cpp/LoomExample.cpp`.

## 8. Threading rules

- **JS thread:** `Runtime::from(jsi::Runtime&)`.
- **Any thread:** `latest()` reads, `updateProps`, `updateAnimatedProps`, `updateAnimatedFrame`,
  `updateNativeProps`, subscriptions. `updateAnimatedFrame` sends paint straight to the views only on
  the UI thread (an animation backend callback runs there); from another thread each write takes the
  animation lane.
- **The JS thread, or any thread but the UI thread:** `synced()` reads (they wait for the worker;
  the UI thread never waits for it, except with `loom.js=main`, where it is the JS thread).
- **UI thread:** `onFrameApplied` and `beforeNextFrame` callbacks.
- **Commit thread** (the JS thread, or the Loom worker when it runs): `onLayoutCommitted` callbacks.
  Do not touch views there; hop to the UI thread.
- With `loom.js=main` the JS thread is the UI thread. The rules above still hold and callbacks may
  simply run on the same thread. Do not assume they differ.

## 9. When a library does not adopt the API

A library that still uses Fabric's C++ contracts works: under Loom they are rerouted to Loom's own
code, or are safe no-ops. This is the same in every flavor (debug, release, profiling).

| Fabric contract                                                                                                                             | Under Loom                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ShadowTree::commit` on nodes the library holds                                                                                             | rerouted: the props the commit changes are applied to Loom's nodes; other commits run the transaction on the surface's empty root and its commit hooks |
| `UIManager::registerCommitHook` / `registerMountHook`                                                                                       | kept: commit hooks run on those commits, mount hooks on `reportMount`                                                                                  |
| `UIManager::getNewestCloneOfShadowNode`, `getRelativeLayoutMetrics`                                                                         | rerouted to Loom's layout                                                                                                                              |
| `ShadowTree::getCurrentRevision`, `ShadowTreeRegistry::enumerate/visit`                                                                     | the surface's registry and its root revision (empty root)                                                                                              |
| `MountingCoordinator::setMountingOverrideDelegate`                                                                                          | accepted; never called, because Loom produces no mounting transactions                                                                                 |
| State updates from native code                                                                                                              | rerouted to the node's component                                                                                                                       |
| Animation backend                                                                                                                           | rerouted to Loom's animation lane; C++ Animated writes typed props, Reanimated's JS props and RN's typed `AnimatedProps` are read directly (no `folly::dynamic`) |
| Differentiator, `ShadowViewMutation` lists, `StubViewTree`, Fabric layout animations, the view-transition module, Fabric's mounting manager | no-ops (the code is not compiled; the symbols stay, so libraries still link)                                                                           |

Every symbol React Native exports stays exported, so a library built against React Native links
and loads. The fallback keeps it working; the Loom API is how you get Loom's behavior and speed.

## 10. Testing

- Run the example screen: `apps/loom-test-app` with `--es scenario example` on Android
  (`-scenario example` on iOS). It prints `[example] {...}` with the renderer, a frame
  measured from native, the result of `setOpacity` and the frame count.
- Run the native values check: the same screen publishes a source from a C++ thread, binds a view to it
  and logs `[example-sources] {...}` (the published value, the value of an expression read in C++, and the view's
  width over time, which moves with no JavaScript).
- Run the driver: the `anim-loom-api` screen of `apps/loom-bench-app` animates 60 views with
  `animate()` and logs `[bench] anim-loom-api started=...`; `started=false` means the renderer
  offered no animation backend.
- Build the library both ways: with `loom.renderer=true` (the Loom branch) and with
  `loom.renderer=false` (stock React Native, the Fabric branch).
- A Loom build with `loom.renderer=false` defines `LOOM_RENDERER` as `0`; a stock build has no
  header. Test both.

## 11. Versioning

`LOOM_API_VERSION` versions Loom's own API, never React Native's. Each Loom release supports exactly
one React Native minor, with the same minor number (packaging enforces it), so the
API version does not move with React Native.

- An addition raises the version and keeps the minimum (`LOOM_API_MIN_SUPPORTED_VERSION`), so
  libraries built against an older version keep working; check `LOOM_API_VERSION >= n` for what you
  use. The `Runtime` handle holds only a pointer to its instance, so adding methods never changes its
  size or layout.
- An incompatible change raises the minimum too. Every version is listed in `react/renderer/LoomConfig.h`.
  - **2:** `Runtime` is per React instance; reads became explicit (`latest()`, `synced()`);
    `updateNativeProps` takes the `SurfaceId`; `surfaceOf(tag)` was added.
  - **3:** typed props: `loom::Props` on every write lane, `updateAnimatedFrame`, `typedProps` reads,
    `setInitialMeasuredSizeTyped`.
  - **4:** native values: `loom::Source` and `loom::Expression`.
- Check the version you compile against with a `static_assert`. `Runtime::from` also checks it at
  run time: a library compiled against an API this Loom no longer provides gets `std::nullopt` (and
  one log line), and takes its Fabric path instead of misbehaving.
