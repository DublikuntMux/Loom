# Detect Loom and build

A native library supports both renderers from one codebase: a Loom branch, compiled when the app runs Loom, and the
Fabric branch it already has. This page sets that up.

## Detect Loom

Stock React Native has no Loom header, so test for it first:

```cpp
#if __has_include(<react/renderer/LoomConfig.h>)
#include <react/renderer/LoomConfig.h>
#endif

#if defined(LOOM_RENDERER) && LOOM_RENDERER
#include <react/loom/Loom.h>
static_assert(LOOM_API_VERSION >= 1, "needs Loom API 1");
#else
// Fabric
#endif
```

- `LOOM_RENDERER` is `1` only in Loom builds. A Loom build with `loom.renderer=false` defines it as
  `0`; stock React Native defines nothing and has no `LoomConfig.h`, so the Fabric branch is taken.
- `LOOM_API_VERSION` is the version of Loom's own API (not of React Native). A library compiles
  against the version it needs and checks `LOOM_API_VERSION >= n`. See [Versioning](/guide/libraries/testing#versioning).
- The header is the same in the prebuilt and in a source build. Android publishes it through the
  `ReactAndroid::reactnative` prefab module (`include/react/renderer/LoomConfig.h` and
  `include/react/loom/Loom.h`); iOS ships both in the headers xcframework and in the `React-Fabric`
  pod.

## Build setup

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

## The `#if LOOM_RENDERER` split

The two backends have the same shape, so the rest of the module does not know which one it runs.

::: code-group

```cpp [Loom]
class Backend {
 public:
  explicit Backend(loom::Renderer renderer) : renderer_(std::move(renderer)) {
    // runs on the UI thread right after a frame's batch was applied
    subscription_ = renderer_.onFrameApplied(
        [this](const loom::FrameInfo&) { frames_.fetch_add(1); });
  }

  static std::unique_ptr<Backend> create(jsi::Runtime& rt) {
    auto renderer = loom::Renderer::from(rt);
    return renderer ? std::make_unique<Backend>(*renderer) : nullptr;
  }

  // the frame in the surface, from Loom's layout
  std::optional<Rect> measure(Tag tag) const {
    if (auto surfaceId = surfaceOf(tag)) {
      // called from JS: a synced read includes the commits this thread already made
      if (auto metrics = renderer_.synced().layoutRelativeTo(*surfaceId, tag, std::nullopt)) {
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
    renderer_.updateAnimatedProps(*surfaceId, tag, std::move(props));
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
