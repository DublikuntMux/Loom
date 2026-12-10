---
aside: false
---

# Reading and writing nodes

Everything a native library does with Loom's tree goes through one handle, `loom::Renderer`, the Loom renderer of one
React instance. Get it, find the surface a tag is on, then read and write.

The whole API in one sketch:

```cpp
using namespace facebook::react;

auto renderer = loom::Renderer::from(jsRuntime);       // std::nullopt when the app doesn't run Loom
if (!renderer) return;                                 // → take your Fabric path

auto surface = renderer->surfaceOf(tag);              // which surface the node is on

// Reads: latest() never blocks; synced() waits until JS's own commits are applied
auto frame = renderer->latest().layout(*surface, tag);        // UI thread
auto props = renderer->synced().props(*surface, tag);         // JS thread: sees what JS just wrote

// Writes: three lanes, each taking Loom's typed props (or a folly::dynamic, converted at the call)
loom::Props props;
props.set(loom::Key::Opacity, 0.5);
renderer->updateProps(*surface, tag, props);          // like a React commit
renderer->updateAnimatedProps(*surface, tag, props);  // per frame, no commit
renderer->updateAnimatedFrame(*surface, views);       // a whole frame: views is [(tag, props)], one host call
renderer->updateNativeProps(*surface, tag, props);    // like setNativeProps
auto typed = renderer->latest().typedProps(*surface, tag);    // the node's props, shared, no copy

// Frames: subscriptions unsubscribe when the handle is destroyed
auto sub = renderer->onFrameApplied([](const loom::FrameInfo& frame) { /* UI thread, after a batch */ });
renderer->beforeNextFrame(*surface, [] { /* UI thread, before this surface's next batch */ });
```

The details (all in `facebook::react::loom`, value types are React Native's own):

- **Entry:** `Renderer::from(jsi::Runtime&)` on the JS thread, or `Renderer::from(const ContextContainer&)`
  anywhere you have the container. Both return `std::nullopt` when the app does not run Loom. A
  `Renderer` belongs to one React instance: tags are unique only within an instance, and every call
  is answered by that instance alone (two React hosts in one app never see each other's nodes).
- **Surfaces:** `forEachSurface`, `surfaceOf(tag)` (the surface the node is mounted on; `synced().surfaceOf(tag)` also finds a node JavaScript just created).
- **Reads, two explicit modes:**
  - `renderer.latest()` never blocks, on any thread. It answers from the latest computed commit and
    returns `std::nullopt` while a commit is being computed at that instant (try again next frame).
    Use it on the UI thread.
  - `renderer.synced()` first waits until every commit submitted before the call has been applied,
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

## Writing a prop: which lane

<LoomDiagram name="liblanes" />

- **`updateProps`**: a change that should behave like a React commit.
- **`updateAnimatedProps`**: a value that changes every frame; writes of one frame are coalesced and laid out together.
- **`updateAnimatedFrame`**: a whole frame of many views in one call, the fastest path for an animation driver
  ([Animating from C++](/guide/libraries/animating)).
- **`updateNativeProps`**: like `setNativeProps`, remembered so the next commit does not undo it.

Each lane takes Loom's typed props ([Typed props](/guide/libraries/typed-props)), or a `folly::dynamic`, converted at the
call.
