# Typed props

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
  See [Animating from C++](/guide/libraries/animating).
- **React Native's bag still works:** `updateAnimatedProps(AnimatedPropBag)` reads a bag's typed props
  value by value (layout props included), its `rawProps` in place, and a `loomProps` member as it is.
  Only a prop with no direct form (filter, box shadow, cursor, the layout enums) goes through React
  Native's serializer.

The same holds for animation libraries that use React Native's animation backend instead of this API:
C++ Animated writes typed props, and Reanimated's frames are read from its JS objects directly.
