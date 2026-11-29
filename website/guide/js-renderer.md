---
aside: false
---

# The Loom JS renderer

React Native ships one JavaScript renderer, `ReactFabric`. It calls the native UI manager once per
node while React renders (`createNode`, `cloneNode`, `appendChild`) and again when the commit
completes. Loom's native renderer works with it, and it is the default. The **Loom JS renderer**
is Loom's own replacement: a small host layer on top of React's reconciler that writes every
commit into one numeric buffer and hands it to native in a single call.

Apps and libraries do not change. `View`, `Text`, refs, `findNodeHandle`, `measure`, the
responder system, DevTools and the rest of React Native's public surface behave as they do on
`ReactFabric`; the deliberate differences are listed [below](#differences-from-fabric).

## Why

- **One native call per commit.** Nothing crosses to native while React renders, and nothing
  crosses per node at commit. Native reads the whole commit in one pass.
- **JavaScript decides what changed.** Both prop objects are already in JavaScript, so it compares
  them, drops keys native does not know, and sends only changes. Native receives no clones and
  no flattened styles.
- **Native does the merging.** Style layers are merged and diffed against the last committed
  style in C++, with typed values.
- **Fewer fibers.** `View` and `Text` elements become host elements directly instead of a wrapper
  component plus a host component.

How it works is in the [architecture page](/architecture/js-renderer).

<LoomDiagram name="jsrflow" />

## Choosing the renderer

`jsRenderer` is a startup setting with two values: `fabric` (the default) and `loom`. The renderer
is chosen before React loads, so it cannot change at runtime.

| Where | How |
|---|---|
| Expo config plugin | `["react-native-loom", {"jsRenderer": "loom"}]` |
| Android manifest | `<meta-data android:name="loom.jsRenderer" android:value="1" />` |
| Android, one run | `adb shell setprop debug.loom.js_renderer loom`, then cold start the app |
| iOS Info.plist | `jsRenderer` (a boolean) in the `Loom` dictionary |
| iOS, one run | the launch argument `-LoomJsRenderer loom` (a user default) |

The manifest and `Info.plist` values are the build's defaults; the system property and the user
default override them. On Android the property accepts `loom`, `fabric`, `1` and `0`. See
[Configuration](/reference/configuration) for how Loom's other settings are resolved.

Both renderers are bundled in every build, so switching needs no rebuild. To see which one runs:

```js
import {Loom} from 'react-native-loom';

Loom.jsRenderer; // 'loom' or 'fabric'; read-only
```

The Loom JS renderer needs React 19.3. It uses its own copy of `react-reconciler` (0.34.0) with
the app's `react`, and the Metro integration (`withLoom`) checks the versions it can at bundle time. It also
needs `scheduler` to resolve to its native runtime build (`index.native.js`), which is the default
in a React Native app, and fails the bundle if it does not.

## What stays identical

For apps and libraries:

- The public exports of `ReactFabric`: `render`, `unmountComponentAtNode`, `stopSurface`,
  `createPortal`, `findNodeHandle`, `findHostInstance_DEPRECATED`, `dispatchCommand`,
  `sendAccessibilityEvent`, and the helpers Reanimated and Gesture Handler use.
- Host component names, view configs and prop processing (`processColor`, `transform`, custom
  `process` and `diff` functions of native components).
- `ref`s return the same public instances (`ReactNativeElement`, `ReadOnlyText`), including
  `measure`, `getBoundingClientRect` and the rest of NativeDOM.
- Events: names, phases, `SyntheticEvent` fields, the responder system, `PanResponder`'s
  `gestureState`, and `onLayout`. See [JS events](/architecture/js-events).
- Error handling: React's `onUncaughtError`, `onCaughtError` and `onRecoverableError` options
  work, and by default errors go to the same LogBox and component stacks as on `ReactFabric`.
- `StyleSheet.create` returns the same objects. Loom adds a hidden, non-enumerable ID to each,
  which `Object.keys`, spreads and `StyleSheet.flatten` do not see.
- Hidden `Activity` and `Suspense` content, portals, and `useDeferredValue` and transitions,
  which come from React's own scheduler.
- Node handles that [Reanimated](/guide/reanimated) and the other
  [supported libraries](/guide/compatibility) take from instances.
- [Signals](/guide/signals) and [first-screen snapshots](/guide/snapshots), which build on this
  renderer.

## Differences from Fabric

| Behavior | `ReactFabric` | Loom JS renderer |
|---|---|---|
| Event listeners | Updated while React renders, so a handler from a render that has not committed can run | Read from the props of the last commit |
| `concurrentRoot` argument of `render` | Honored | Ignored: every root is concurrent |
| Hidden text (`Activity`, `Suspense` fallbacks) | Throws `Not yet implemented` | Hidden |
| Portals | Accepted for any root tag | The target must be the root tag of the root that renders the portal |
| Nested attribute sets in a view config other than `style` | Supported | Not supported; logged once in development, and the attribute is dropped |
| `enableNativeEventTargetEventDispatching` | Honored | See [JS events](/architecture/js-events#event-target-dispatching) |
| Style attribute preprocessors | Read live | Read when a host type is first used, so `StyleSheet.setStyleAttributePreprocessor` calls after the first render of that type are missed |

React Native's own view configs have no nested attribute set other than `style`. Check a custom
native component's `validAttributes` if it uses one.

A registered style (an object returned by `StyleSheet.create`) must not be mutated afterwards. In
development it is frozen, as on `ReactFabric`; in production a later mutation is not seen.

## Library compatibility

Libraries that reach into React's internals keep working because the instances behind
`fiber.stateNode` use the field names of Fabric's `canonical` object:

| Code reads | Result |
|---|---|
| `fiber.stateNode.node` | A native node handle, created on first read |
| `stateNode.canonical.nativeTag`, `canonical.currentProps`, `canonical.publicInstance`, `canonical.viewConfig` | The same values Fabric gives |
| `getNodeFromInternalInstanceHandle`, `getPublicInstanceFromInternalInstanceHandle` | Walk the fiber as Fabric's do |
| `findNodeHandle(ref)` | The numeric tag |

Two things differ for code that goes this deep:

- `currentProps` holds the props of the last commit, not of the render in progress.
- A text instance has `node` but no `canonical`, as in Fabric.

Native node handles stay valid until the view is removed. After that, reads on a handle return
empty results and writes do nothing. Libraries that need a shadow node (Reanimated's
`shadowNodeFromValue`) get one through the Fabric compatibility layer, built only for the
components that need it.

With this renderer the Metro integration routes `react/jsx-runtime` through Loom's JSX runtime.
It turns a `<View>` or `<Text>` element into its host element directly, so React reconciles one
fiber instead of a wrapper and a host component. The `ref` is attached to the host element and
yields the same public instance. A `View` whose props the wrapper rewrites (`aria-*`, `id`,
`tabIndex`, `accessibilityState` and the like) keeps its wrapper unless the same rewrite can be
applied directly. React DevTools shows these elements as host components without the wrapper.

## Developer tools

- **React DevTools** and **Fast Refresh** attach through the reconciler's standard injection. In
  development builds the renderer also supplies the data the element inspector and DevTools'
  inspect-on-device use.
- **LogBox** shows component stacks for errors, as on `ReactFabric`.
- Debug builds of Loom's native code validate every commit: an unknown tag or an undefined ID
  aborts the surface and reports the op offset. Release builds do not validate.

## Comparing the two renderers

The renderer is chosen at cold start and both are in the same build, so an A/B needs one build
and a relaunch:

```sh
# Android
adb shell setprop debug.loom.js_renderer fabric   # A
adb shell setprop debug.loom.js_renderer loom     # B

# iOS (Xcode scheme arguments, or the launch call)
-LoomJsRenderer fabric
-LoomJsRenderer loom
```

The benchmark app's runner does this for you, rotating the order each round:

```sh
node apps/loom-bench-app/bench/run.js --platform android --device <adb serial> \
  --variants fabric-js,loom-js --suites tti:home --rounds 6
```

On a low-end device, alternate A B A B in one session; results drift with heat. See
[Benchmarks](/benchmarks) for what is measured.

## Known limits

- Portals into another root are not supported.
- Nested attribute sets other than `style` are not supported.
- Style attribute preprocessors added after a host type's first use are missed.
- The Loom JS renderer is pinned to React 19.3 and `react-reconciler` 0.34.0. Another React
  version needs a branch of Loom built for it.
- A registered style mutated after `StyleSheet.create` is not re-sent in production.

### Fiber folding (experimental)

A second startup setting, `jsFold` (`debug.loom.js_fold`, `loom.jsFold`, `LoomJsFold`), folds
subtrees of host `View` and `Text` elements into one fiber. It is off by default, read-only from
JavaScript, and ignored under `fabric`. It is an experiment; do not rely on it.
