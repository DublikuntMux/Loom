# Animating from C++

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
