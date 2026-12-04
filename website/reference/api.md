# API reference

Every export of `react-native-loom`, with the signature from its type declarations. Read this page
to look up a name; the guides explain how to use each one. Without the Loom renderer (on React
Native's own renderer) the same names import and work as plain JavaScript: a component that reads Loom
state renders again when it changes, and nothing is bound to a view.

## Loom

```ts
import {Loom} from 'react-native-loom';
```

`Loom` holds the runtime settings (read and write) and the build info (read-only). The settings,
their defaults per platform and their overrides are on [Configuration](/reference/configuration).

## Signals

| Export          | Signature                                                                                                         |
| --------------- | ----------------------------------------------------------------------------------------------------------------- |
| `signal`        | `signal<T>(initial: T, options?: SignalOptions): Signal<T>`                                                       |
| `computed`      | `computed<T>(fn: () => T, options?: {name?: string}): Computed<T>`                                                |
| `effect`        | `effect(fn: () => void \| (() => void)): () => void`. Runs now and when a signal it read changes; returns dispose |
| `batch`         | `batch<T>(fn: () => T): T`. Writes notify once at the outermost end                                               |
| `untracked`     | `untracked<T>(fn: () => T): T`                                                                                    |
| `isSignal`      | `isSignal(value: unknown): value is ReadonlySignal<unknown>`                                                      |
| `isSignalsUsed` | `isSignalsUsed(): boolean`. True once any signal was created                                                      |
| `IS_SIGNAL`     | The marker symbol every signal carries                                                                            |

`Signal<T>` has `value: T` (read and write), `peek(): T`, `subscribe(listener): () => void` and
`readonly name?: string`. `ReadonlySignal<T>` has the same without writing; `Computed<T>` is
`ReadonlySignal<T>`.

`SignalOptions`:

| Option   | Effect                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------ |
| `name`   | The name devtools show. Without one, development builds use the call site                                    |
| `native` | Lets a binding skip the JavaScript commit ([Native updates](/guide/signals/native)). Needs the Loom renderer |

Guides: [Loom state](/guide/signals/).

## Hooks

| Hook              | Signature                                                                                                   |
| ----------------- | ----------------------------------------------------------------------------------------------------------- |
| `useLoomSignal`   | `useLoomSignal<T>(initial: T \| (() => T), options?: SignalOptions): Signal<T>`. Created once per component |
| `useLoomComputed` | `useLoomComputed<T>(fn: () => T, options?: {name?: string}): Computed<T>`                                   |
| `useLoomEffect`   | `useLoomEffect(fn: () => void \| (() => void)): void`. No dependency array                                  |
| `useLoomLayoutEffect` | `useLoomLayoutEffect(fn: () => void \| (() => void)): void`. `useLoomEffect` before paint            |
| `useLoomMount`    | `useLoomMount(fn: () => void \| (() => void)): void`. Once after the first commit                           |
| `useLoomStore`    | `useLoomStore<T extends object>(initial: T \| (() => T), options?: StoreOptions): T`. Created once per component |

There is no hook for reading a value: read `.value`, and the compiler decides what the read subscribes
([Reading values](/guide/signals/reading)).

## Stores

| Export        | Signature                                                                                                  |
| ------------- | ---------------------------------------------------------------------------------------------------------- |
| `createStore` | `createStore<T extends object>(initial: T, options?: StoreOptions): T`. A proxy over a plain object: every field reactive, every change tracked (new keys, `delete`, index and `length` writes) |
| `snapshot`    | `snapshot<T>(value: T): Snapshot<T>`. An immutable copy of a store part; any other value is returned as is  |
| `isStore`     | `isStore(value: unknown): boolean`. True for a store or a nested part of one                               |

`StoreOptions`: `name?: string`, the name DevTools show (the plugin adds it). `Snapshot<T>` is `T`,
read-only at every depth. Guide: [Stores](/guide/signals/stores).

## LoomList

```ts
import {LoomList, type LoomListHandle} from 'react-native-loom';
```

`LoomList<T>(props: LoomListProps<T> & {ref?: Ref<LoomListHandle>})`. The props:

| Prop | Type | Default |
|---|---|---|
| `data` | `ReadonlyArray<T>` | |
| `sections` | `ReadonlyArray<{data: ReadonlyArray<T>, ...}>`, instead of `data` | |
| `keyExtractor` | `(item, index) => string` | required |
| `renderItem` | `({item, index, previous, next, section}) => element` | required |
| `renderSectionHeader`, `renderSectionFooter` | `({section}) => element` | |
| `getItemType` | `(item, index) => string \| number` | one type |
| `getItemSpan` | `(item, index) => 'full' \| 1` | `1` |
| `isStickyItem` | `(item, index) => boolean` | |
| `stickySectionHeaders` | `boolean` | `false` |
| `horizontal` | `boolean` | `false` |
| `estimatedItemSize` | `number` | `64` |
| `itemGap`, `columnGap` | `number` | `0` |
| `numColumns` | `number` | `1` |
| `masonry` | `boolean` | `false` |
| `contentContainerStyle` | a style; only its padding is used | |
| `ListHeaderComponent`, `ListFooterComponent`, `ListEmptyComponent` | an element or a component | |
| `initialScrollIndex`, `initialScrollKey`, `initialScrollOffset` | `number`, `string`, `number` | |
| `initialScrollAlign` | `'start' \| 'center' \| 'end'` | `'start'` |
| `alignItemsAtEnd` | `boolean` | `false` |
| `maintainScrollAtEnd` | `boolean \| {threshold?: number}` (viewports) | `false`; `true` is `{threshold: 0.1}` |
| `onStartReached`, `onEndReached` | `({distanceFromStart}) / ({distanceFromEnd}) => void` | |
| `onStartReachedThreshold`, `onEndReachedThreshold` | `number` (viewports) | `1` |
| `onViewableItemsChanged` | `({viewableItems, changed}) => void` | |
| `onItemsShown` | `(keys: string[]) => void`, after a scroll settles | |
| `reorderable` | `boolean` | `false` |
| `reorderScope` | `'list' \| 'section'` | `'list'` |
| `onReorder` | `({key, fromIndex, toIndex, toSection}) => void` | |
| `refreshControl` | a `RefreshControl` element | |
| `extraData` | anything; a change renders the cells again | |
| `listId` | `string`: remembers the measured average row size across mounts | |

`LoomListHandle`: `scrollToIndex({index, animated?, align?, offset?})`, `scrollToKey({key, animated?,
align?, offset?})`, `scrollToOffset({offset, animated?})`, `scrollToEnd({animated?})`,
`scrollToStart({animated?})`, `getAnchor(): {key, index, offset} | null`, `settleReorder(accepted)`.

Guides: [LoomList](/guide/loomlist/).

## `loomComponent`

```ts no-check
loomComponent<P extends object>(
  fn: (props: SignalProps<P>) => React.ReactElement | null,
): React.ComponentType<P>
```

`SignalProps<P>` is `{readonly [K in keyof P]-?: ReadonlySignal<P[K]>}`. See
[Components with Loom state](/guide/signals/components).

## LoomShell

`LoomShell: React.ComponentType<LoomShellProps>`, with `LoomShellProps extends ViewProps`:

| Prop    | Type      | Default                                                 |
| ------- | --------- | ------------------------------------------------------- |
| `id`    | `string`  | `'shell'`                                               |
| `ready` | `boolean` | `true`                                                  |
| `color` | `string`  | light `rgba(0,0,0,0.08)`, dark `rgba(255,255,255,0.14)` |

See [LoomShell](/guide/snapshots/loomshell).

## LoomSnapshot

```ts
import {LoomSnapshot} from 'react-native-loom';
```

| Method                                                                  | Effect                                                                                      |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `capture(routeKey: string, options?: LoomSnapshotCaptureOptions): void` | Captures the current screen. Does nothing when snapshots are off or the launch was replayed |
| `disable(routeKey: string): void`                                       | Forgets the route's snapshot now                                                            |
| `clearAll(): void`                                                      | Deletes every stored snapshot                                                               |
| `setVariant(key: string): void`                                         | Names the app's variant; snapshots are kept per variant                                     |
| `invalidate(reason: string): void`                                      | `clearAll`, with the reason in the trace                                                    |
| `status(): LoomSnapshotStatus \| null`                                  | What the store holds; `null` when snapshots are unavailable                                 |
| `isHydrating(): boolean`                                                | True while a replayed screen is being hydrated                                              |
| `isReplayed(): boolean`                                                 | True when this launch's first screen was replayed. Constant after the first render          |

`LoomSnapshotCaptureOptions`: `sensitive?: boolean`, `maxAgeMs?: number` (default and `0`: 24 hours;
a bundled snapshot has no age limit).

`LoomSnapshotStatus`:

| Field         | Meaning                                                                                                                                                                                                           |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `launchRoute` | The route this launch replayed, or `null`                                                                                                                                                                         |
| `lastLaunch`  | `{launchKey, outcome, readMs, parseMs}`                                                                                                                                                                           |
| `variant`     | The variant key in effect (`""` when none)                                                                                                                                                                        |
| `bundled`     | How many snapshot files the build ships                                                                                                                                                                           |
| `routes`      | `{route, disabled, variants[]}`; each variant is `{file, mismatches, disabled, ageMs}` plus optional `bytes`, `nodes`, `appVersion`, `buildNumber`, `osVersion`, `scheme`, `variant`, `locale`, `width`, `height`, `fontScale` |

Guides: [Snapshots](/guide/snapshots/), [Privacy and the lifecycle API](/guide/snapshots/privacy).

## LoomSnapshotSplash

```ts
import {LoomSnapshotSplash} from 'react-native-loom';
```

The app's JavaScript splash. A replayed launch plays its exit animation natively over the replayed
screen, before JavaScript runs.

| Prop           | Type                                                  | Meaning                                                                                                  |
| -------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `animation`    | `{[target: string]: LoomSplashTarget}`                | By target: `root` is the splash, any other key a `Target` id or `nativeID` inside it. Or a preset         |
| `play`         | `boolean`                                             | Plays `animation` on a normal launch too (native driver, the same values a replay plays), then unmounts |
| `hold`         | `number`                                              | With `play`: ms a normal launch shows the splash first. A replay never holds                             |
| `onFinish`     | `() => void`                                          | The splash is gone: after `play` ends, or at mount on a replayed launch                                  |
| `captureDelay` | `number`                                              | ms after mount before native draws the splash. Default 300                                               |
| `onLayout`, `style`, `children` |                                      | As on `View`                                                                                             |

`LoomSplashTarget`: a Reanimated `Keyframe`, keyframes (`{0: {...}, 100: {...}}`), or
`{keyframes, duration?, delay?}`. Keyframes animate `opacity`, `scale`, `translateX`, `translateY`
and `rotate`, with an optional `easing` per keyframe.

| Member                                 | Meaning                                                                                       |
| -------------------------------------- | --------------------------------------------------------------------------------------------- |
| `LoomSnapshotSplash.Target`            | `{id, style?, pointerEvents?, children}`: a part the animation moves by `id` (its `nativeID`) |
| `LoomSnapshotSplash.presets.fade()`    | The splash fades out. 250 ms                                                                  |
| `LoomSnapshotSplash.presets.zoom()`    | The logo dips, then zooms past the screen while the background fades. 450 ms                  |
| `LoomSnapshotSplash.presets.reveal()`  | The logo shrinks and fades while the background grows and fades. 450 ms                       |
| `LoomSnapshotSplash.presets.slideUp()` | The logo pops, then the splash slides up and away. 500 ms                                     |

Presets take `{logo?: string, duration?: number}`; `logo` defaults to `logo`.

Guide: [Splash screens](/guide/snapshots/splash).

## `measureText`

`measureText(text, style?, {width?, numberOfLines?})` returns `{width, height, truncated}`: the size a
`<Text style={style}>` holding `text` gets, synchronously. Throws a `TypeError` for invalid arguments
or without the Loom renderer. See [Measuring text](/guide/measure-text).

## LoomPerformance

| Member | |
| --- | --- |
| `start({budgetMs?})` | Records frames longer than `budgetMs` (default 32). Returns false where the platform has no monitor. |
| `stop()` | Stops and drops what wasn't taken. |
| `isRunning()` | |
| `takeLongFrames()` | `{frames, dropped}`; each frame is `{at, duration, phases: {javascript, commit, mount, replay, other}}` in ms. |
| `launchTimings()` | Milliseconds from process start to each launch point reached. |
| `memoryCounters()` | `{views, pooledViews, nodes, textAttributes, snapshotFiles, snapshotBytes}`, counted when called: native views mounted, views in the platform's recycle pool, renderer nodes and shared text attributes as of the last commit, stored snapshot files and their bytes. |

See [Finding main-thread jank](/guide/jank-reporter#in-release-builds).

## `transition` style

`number | {duration?, delay?, easing?, properties?} | Array<{...}>`. See [Animating style changes](/guide/transition-style).

## State style keys

`':pressed'`, `':focused'`, `':focusWithin'`, `':hovered'`, `':disabled'`, `':selected'`, `':checked'`,
`':placeholderShown'`, `':stuck'`. See [Interaction states](/guide/interaction-states).

## Native sources

`useScrollSource()`, `usePanSource()`, `createScrollSource()`, `createPanSource()`, `keyboard`, and the
`scrollSource` / `panSource` props. See [Scroll, pan and keyboard values](/guide/native-sources). `useEnv(name)` gives an `env()` value the same way; see [Viewport units, `calc()` and `env()`](/guide/style-math#useenv).

## `when` style and `useLayout`

`when: Array<{minWidth?, maxWidth?, minHeight?, maxHeight?, style}>` applies `style` by the parent's
content size, in the layout's frame. `useLayout()` returns `[layout, onLayout]`. See
[Styles by available space](/guide/layout-styles).

## `<ViewTransition>`

React's `ViewTransition`, animated natively in the commit's frame. See [View transitions](/guide/view-transitions).

`registerViewTransitionClass(name, {duration?, delay?, easing?})` gives a class its timing; throws a
`TypeError` for an invalid one. See [Timing with classes](/guide/view-transitions#timing-with-classes).

## TextInput `textCase`, `allowedCharacters`

Native filters for typed text. See [Filtering what's typed](/guide/signals/patterns#filtering-what-s-typed).

## LoomDevOverlay

`LoomDevOverlay: React.ComponentType<{bottom?: number}>`. The in-app devtools for apps without the
React Native DevTools panel: a pill that opens the Signals, Renders, Compiler, Snapshots and Renderer
tabs.
`bottom` is the distance from the bottom edge in points (default 90). Development builds only; in
production it renders nothing.

## LoomDevtools

`LoomDevtools: LoomDevtoolsApi | null`. The development event stream the panel and the overlay read;
`null` in production and under stock React Native.

| Member                                            | Effect                                                                                                                          |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `subscribe(listener)`                             | Calls `listener` with each `LoomDevtoolsEvent` (`{seq, t, type, ...}`); returns unsubscribe                                     |
| `getEvents()`                                     | The recorded events                                                                                                             |
| `clear()`                                         | Clears them                                                                                                                     |
| `setVerbose(verbose)`                             | Keep the writer's stack with every signal write                                                                                 |
| `listSignals()`                                   | Every signal, computed value and tracked store field with its value, place, sources, observers and bindings (`{tag, path, mode: 'js' \| 'native', reason}`) |
| `highlight(tag)`                                  | Highlights a bound native view in the React DevTools overlay; `false` when it could not                                         |
| `nativeSnapshots()`                               | The native snapshot store's contents                                                                                            |
| `deleteSnapshot(route)`, `disableSnapshot(route)` | Delete or disable a route                                                                                                       |

## Native snapshot API

| Platform | API                                                                                                                                                                     |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Android  | `LoomSnapshotEvents.setLaunchKey(key)`, `setVariant`, `clearAll(context)`, `addFirstFrameListener`                                                                      |
| iOS      | `+[RCTSurfacePresenter loomSetSnapshotLaunchKey:]`, `loomSetSnapshotLaunchURL:`, `loomSetSnapshotVariant:`, `loomClearSnapshots`; notification `LoomSnapshotFirstFrame` |

See [Setup](/guide/snapshots/setup), [Privacy](/guide/snapshots/privacy) and
[Splash screens](/guide/snapshots/splash).
