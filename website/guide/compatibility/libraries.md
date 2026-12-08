# Supported libraries

Most libraries work on Loom unchanged, with no Loom-specific setup. Loom replaces Fabric's
shadow tree and mounting, not the interfaces libraries are written against:

- **Generated (codegen) components and view managers** mount through the same component views
  and view managers as on stock React Native.
- **Turbo Modules and Nitro modules** are untouched.
- **Fabric's C++ contracts** that libraries reach into are presented by Loom on its own tree:
  - a component whose descriptor carries its own logic (custom state, `adopt`,
    `measureContent`, a hand-written ShadowNode) gets a real ShadowNode, so its layout, state
    updates from native code and measuring behave as in Fabric;
  - `ShadowTree::commit` from a library is applied to Loom's tree;
  - `UIManager::getNewestCloneOfShadowNode` and `getRelativeLayoutMetrics` read Loom's tree;
  - React Native's shared animation backend writes animated props straight to views.

React Native's own `Animated` runs every animation natively on Loom, including ones written with
`useNativeDriver: false`. See [Animated](/guide/motion/animated).

::: tip Think of a travel adapter
Libraries are built with Fabric-shaped plugs. Loom's wall sockets are a different shape, so Loom
keeps an adapter in every socket that a Fabric plug can use. A library plugs in exactly as before.
An adapter that nothing is plugged into costs nothing.
:::

Each of these costs nothing until a library uses it: a plain generated component gets no
ShadowNode, and an app without animations pays nothing for the animation backend.

One library needs more than these contracts: Reanimated's layout animations and shared element
transitions. Loom builds a small adapter into the app for it, automatically. See
[Reanimated](/guide/motion/reanimated).

## Verified libraries

Each library below has a self-checking screen in Loom's compatibility app that exercises its native side (mounting, layout, measuring, commands,
state from native code, events) and compares the results with what the library should
produce. The screens run on iOS and Android devices, with JavaScript on the main thread and on
its own thread, on React Native 0.89.

| Library                                | Version           | Notes                                                                                            |
| -------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------ |
| react-native-reanimated                | 4.7.1 and 4.8.0   | Animations, layout animations, shared element transitions. See [Reanimated](/guide/motion/reanimated)   |
| react-native-worklets                  | 0.13.1 and 0.14.0 |                                                                                                  |
| react-native-screens                   | 4.30.1            | With @react-navigation/native-stack: push, pop, header, modal, transparent modal                 |
| @react-navigation/native-stack         | 7.21.0            |                                                                                                  |
| @react-navigation/bottom-tabs          | 7.21.0            |                                                                                                  |
| react-native-safe-area-context         | 5.11.1            | Insets and `SafeAreaView` layout from native state                                               |
| react-native-gesture-handler           | 3.5.0             | Gesture detectors mount and lay out; touch handling is checked with a separate touch-driven flow |
| @gorhom/bottom-sheet                   | 5.2.14            | Built on Reanimated and gesture-handler                                                          |
| react-native-keyboard-controller       | 1.23.0            |                                                                                                  |
| react-native-unistyles                 | 3.8.1             | Style updates applied from C++ to mounted views. Trees fold, see [UI kits](#ui-kits)              |
| nativewind                             | 5.0.0-rc.2        | With Tailwind 4. Trees render unfolded, see [UI kits](#ui-kits)                                  |
| uniwind                                | 1.14.1            | With Tailwind 4. Trees fold, see [UI kits](#ui-kits)                                             |
| tamagui                                | 3.3.3             | Runtime and compiler mode. React Native's own `View` and `Text` still fold, see [UI kits](#ui-kits) |
| @shopify/flash-list                    | 2.3.3             |                                                                                                  |
| @legendapp/list                        | 3.7.2             | Including `scrollToIndex`                                                                        |
| react-native-pager-view                | 10.0.0            | Including `setPage`                                                                              |
| @shopify/react-native-skia             | 2.14.0            |                                                                                                  |
| react-native-svg                       | 15.16.1           | Custom layout and measuring                                                                      |
| lottie-react-native                    | 7.5.0             |                                                                                                  |
| react-native-webview                   | 14.0.1            |                                                                                                  |
| react-native-maps                      | 1.29.11           |                                                                                                  |
| react-native-video                     | 6.19.3            | Playback needs network access on the device                                                      |
| react-native-vision-camera             | 5.2.4             | Real camera preview (Nitro props with JS-only values)                                            |
| @react-native-community/slider         | 5.2.2             | Intrinsic size measured as on Fabric                                                             |
| @react-native-community/datetimepicker | 9.3.0             |                                                                                                  |
| react-native-linear-gradient           | 2.8.3             |                                                                                                  |

## UI kits

Style libraries work with Loom without any setting. What differs between them is whether their trees fold
([view folding](/guide/rendering/folding)): folding applies to a tree of React Native's own `View` and `Text`, so a
library that puts its own components in their place renders that tree unfolded, correctly, unless the component tells
Loom what it does. It does that with [`loomHost`](/guide/libraries/wrapping-view-text), one
function on the component.

Wrap the Metro config in `withLoom` last, after the library's own wrapper. The library's Metro plugin then sees the app's
`react-native` imports and may redirect them to its components, while React Native's own files resolve as they do
without the plugin.

### Adapters are temporary

`loomHost` is new, and Loom's public API for libraries is still being settled; it may change before it is stable. Until
the libraries adopt it, Loom ships adapters for Unistyles and Uniwind (`react-native-loom/adapters`). An adapter sets
`loomHost` on the library's components from outside, which means importing files that are not part of the library's
public API. That is why adapters are temporary:

- An adapter runs only when the installed major version is one it was written for and every file it imports exists,
  and it checks what it imports before it sets anything. A release that changes those files makes the adapter step
  aside: the trees render unfolded, as without Loom's adapter, and nothing breaks.
- Each adapter is removed once its library ships `loomHost` itself. The sections below say what each library needs to
  do for that.

### Unistyles

Today: folds, through Loom's adapter (Unistyles 3, tested on 3.8.1). Unistyles replaces `View` and `Text` with wrappers
that link each styled node to its native registry; the adapter makes the same link for the nodes of a folded block.
Theme switches reach folded nodes from C++ with no render, and scoped themes work.

What Unistyles needs to do so the adapter can be removed:

- Put `loomHost` on the `View` and `Text` its Babel plugin points to. For a style with a unistyle it returns the ref
  callback its wrapper passes today: `UnistylesShadowRegistry.add(ref, style, scope)`, and a cleanup that calls
  `remove(ref)`. It forwards the caller's ref (`env.ref`) and reads `ScopedThemeContext` with `env.read`.
- Nothing else: the registry stays private to Unistyles.

### Uniwind

Today: folds, through Loom's adapter (Uniwind 1, tested on 1.14.1). Uniwind replaces `View` and `Text` with wrappers that
resolve `className` with a hook; the adapter resolves it with Uniwind's own style store for the nodes of a folded block
and follows what each style depends on, so a theme switch (`dark:` classes) or an orientation change updates folded
nodes with no render.

What Uniwind needs to do so the adapter can be removed:

- Put `loomHost` (with `mapsProps`) on its `View` and `Text`. It returns the props its wrapper passes to React Native's
  component, from `UniwindStore.getStyles` with the `UniwindContext` read through `env.read`, and a `subscribe` to the
  style's dependencies through `UniwindListener`.
- For `Text`, the same props its `Text` adds (line breaks, `numberOfLines` from line clamping, the accent color as
  `selectionColor`). A `Text` with a press handler is never folded, so its pressed state is not needed.

### NativeWind

Today: renders unfolded, correctly, on both lines; there is no adapter. NativeWind 5 (`react-native-css`) keeps state per
styled element: rule observers, CSS variables and container queries inherited through context, and interaction state for
hover, focus and active. A folded node has no component to keep that state in, so an adapter from outside would have
to reimplement it. NativeWind 4 creates the elements itself through its JSX import source, so the compiler leaves those
files as plain JSX.

What NativeWind needs to do for its trees to fold:

- Put `loomHost` (with `mapsProps`) on the components it puts in place of `View` and `Text`: a function from the props
  and what it reads (variables and containers, through `env.read`) to the props it renders, and a `subscribe` to the
  rules, media queries and variables the result depends on.
- Keep a node's own state with `env.state` and `env.invalidate()` where it needs it (interaction states); an element
  with press or focus handlers is never folded, so most of it is not needed for a folded node.

Separately from Loom: NativeWind 5 needs `expo` and `@expo/metro-config` installed in an app that is not an Expo app, and
the `lightningcss` that `react-native-css` was built against (1.30.1).

### Tamagui

Today: works in runtime mode and in compiler mode, with no adapter. Tamagui's components are its own, so they render as
Tamagui renders them, and React Native's own `View` and `Text` next to them fold. Its compiler flattens its components
into its own `View`, which Loom leaves alone, so compiler mode needs nothing from Loom. The compiler
(`@tamagui/metro-plugin`) runs on Metro 0.84 to 0.87, which React Native 0.87 and 0.88 use.

What Tamagui needs to do:

- Support Metro 0.88 in `@tamagui/metro-plugin`, for React Native 0.89: today it stops with "requires the Metro 0.84 to
  0.87 resolver contract".
- Optionally, for its own components to fold: `loomHost` (with `mapsProps`) on the `View` its compiler and its styled
  components render, resolving theme tokens with the theme read through `env.read` and a `subscribe` to theme changes.

### Emotion and other JSX import sources

A library that creates the elements itself, through a JSX import source other than React's or a JSX pragma, makes the
compiler leave the file as plain JSX: its runtime does work when the element is created, which a folded tree never does.
To fold, such a library would put `loomHost` on the components it renders instead.

A library that reaches into the renderer can also talk to Loom directly; see
[Supporting Loom in your library](/guide/libraries/).

Libraries that render with Loom's own JS renderer or bind signals need nothing extra: they see the same host components ([Loom's JS renderer](/guide/rendering/js-renderer)).

A library missing from the list works if it uses only the interfaces above, which is what most
libraries do. If one does not, report a minimal reproduction: Loom treats it as a Loom bug, since
libraries are meant to work unchanged.

## New React Native releases and library releases

Some library releases predate the newest React Native minor and declare support only up to the one
before it (Reanimated 4.7.x on React Native 0.89, for example). Where such a release fails to build or
misbehaves on the new minor itself, independently of Loom, Loom's integration applies the smallest build-level fix
that makes it work, without modifying `node_modules`.
