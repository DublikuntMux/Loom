---
outline: [2, 3]
---

# Startup

::: warning Experimental
First-screen snapshots are experimental and under development. Their behavior, APIs and stored format can change between releases. A snapshot is a copy of what was on screen, saved on the device: mark private screens `sensitive` and call `clearAll()` on logout ([Privacy](/guide/startup/privacy)).
:::

Components and calls that show content before JavaScript has finished. Snapshots are a startup setting,
off by default; see [Snapshots](/guide/startup/) and [Setup](/guide/startup/setup). They need the `startup`
[feature](/reference/configuration#features).

## Screens that open at once

Guide: [Screens that open at once](/guide/startup/screens). Both need the Loom JS renderer.

### `LoomScreenSnapshot`

A screen that opens at once from a picture of its last visit (native views laid out again), while its
children render in a transition.

<p class="api-meta"><code>ComponentType&lt;LoomScreenSnapshotProps&gt;</code> · takes View props</p>

```tsx
<LoomScreenSnapshot id="profile" style={{flex: 1}}>
  <Profile />
</LoomScreenSnapshot>
```

- `id: string`, required: names the screen; one snapshot per id.
- `sensitive?: boolean`: never stores the screen.

### `LoomScreenPrerender`

Renders screens the user hasn't opened yet, hidden and one at a time once the app is idle, so each
`LoomScreenSnapshot` is stored before the first visit. Place it inside the providers the screens need.
Screens that already have a snapshot are skipped.

<p class="api-meta"><code>ComponentType&lt;LoomScreenPrerenderProps&gt;</code></p>

- `screens: Array<{id, render}>`, required: in order. `render` returns the screen's content, without its
  `LoomScreenSnapshot`.
- `enabled?: boolean`, default `true`: set it to `false` to pause, for example while the user scrolls or
  on a slow network.

## First-screen snapshots

Guide: [First-screen snapshots](/guide/startup/).

### `LoomSnapshot`

Captures the screen under `route` once, `delay` ms after it mounts. The next launch of that route replays
it, with every `LoomShell` inside shown as placeholders. It renders only its children, and does nothing
when snapshots are off.

<p class="api-meta"><code>FunctionComponent&lt;LoomSnapshotProps&gt; &amp; LoomSnapshotApi</code></p>

```tsx
<LoomSnapshot route="home">
  <Home />
</LoomSnapshot>
```

- `route: string`, required: the route the screen is stored and replayed under.
- `delay?: number`, default `500`: milliseconds after mount before the capture, so the screen has settled.
- `sensitive?: boolean`: skips the capture, for a screen showing private data.
- `maxAgeMs?: number`, default 24 hours: the snapshot replays only while younger than this. `0` is the
  default. A bundled snapshot has no age limit.

### `LoomSnapshot.capture`

Captures the current screen under `routeKey`. Does nothing when snapshots are off.

<p class="api-meta"><code>capture(routeKey: string, options?: &#123;sensitive?, maxAgeMs?&#125;): void</code></p>

### `LoomSnapshot.disable`

Forgets the route's snapshot now.

<p class="api-meta"><code>disable(routeKey: string): void</code></p>

### `LoomSnapshot.clearAll`

Deletes every stored snapshot. The next launch is a normal one and captures again.

<p class="api-meta"><code>clearAll(): void</code></p>

### `LoomSnapshot.invalidate`

`clearAll`, for a content change the app knows about. The reason shows in the snapshot trace.

<p class="api-meta"><code>invalidate(reason: string): void</code></p>

### `LoomSnapshot.setVariant`

Names the app's variant, such as a theme or a plan. Snapshots are kept per variant: the key is saved and
applies to the next launch's replay. Keep the number of distinct keys small.

<p class="api-meta"><code>setVariant(key: string): void</code></p>

### `LoomSnapshot.status`

What the store holds; `null` when snapshots are unavailable.

<p class="api-meta"><code>status(): LoomSnapshotStatus | null</code></p>

- `launchRoute`: the route this launch replayed, or `null`.
- `lastLaunch`: `{launchKey, outcome, readMs, parseMs}`.
- `variant`: the variant key in effect (`''` when none).
- `bundled`: how many snapshot files the build ships.
- `routes`: one entry per route, `{route, disabled, variants}`. Each variant (at most four, one per
  environment) is `{file, mismatches, disabled, ageMs}` plus, when known, `bytes`, `nodes`,
  `appVersion`, `buildNumber`, `osVersion`, `scheme`, `variant`, `locale`, `width`, `height` and
  `fontScale`.

### `LoomSnapshot.isHydrating`

True while a replayed screen is being hydrated.

<p class="api-meta"><code>isHydrating(): boolean</code></p>

### `LoomSnapshot.isReplayed`

True when this launch's first screen was replayed from a snapshot. Constant after the first render.

<p class="api-meta"><code>isReplayed(): boolean</code></p>

### `LoomShell`

A region a snapshot stores as placeholders. Where nothing is replayed it is a plain `View`. Guide:
[LoomShell](/guide/startup/loomshell).

<p class="api-meta"><code>ComponentType&lt;LoomShellProps&gt;</code> · takes View props</p>

- `id?: string`, default `'shell'`: names the region in the snapshot.
- `ready?: boolean`, default `true`: while `false`, the children aren't mounted and the placeholders
  stay up.
- `color?: string`: the placeholder color. The default is a neutral gray that follows the color scheme.

## Splash

Guide: [Splash screens](/guide/startup/splash).

### `LoomSnapshotSplash`

The app's splash. A normal launch renders the children over the app, and native draws the splash once.
A replayed launch renders nothing: native shows the drawn splash over the replayed screen on its first
frame and plays `animation`, before any JavaScript runs. Without the Loom renderer it renders the
children.

<p class="api-meta"><code>FunctionComponent&lt;LoomSnapshotSplashProps&gt;</code></p>

```tsx
<LoomSnapshotSplash animation={LoomSnapshotSplash.presets.zoom()} play onFinish={hide}>
  <LoomSnapshotSplash.Target id="logo">
    <Logo />
  </LoomSnapshotSplash.Target>
</LoomSnapshotSplash>
```

- `animation`, required: what a replayed launch plays, by target. `root` is the splash itself; any other
  key is the `id` of a `Target` (its `nativeID`). Each target is drawn without the targets inside it, so
  nested parts animate on their own. `{duration, targets}` sets a default duration (500 ms) for targets
  that give none.
- `play?: boolean`: plays `animation` on a normal launch too, with the native driver and the same values
  a replay plays, then unmounts. Without it the app animates the children itself.
- `hold?: number`: with `play`, milliseconds a normal launch shows the splash before playing. A replay
  never holds.
- `captureDelay?: number`, default `300`: milliseconds after mount before native draws the splash.
- `onFinish?: () => void`: the splash is gone, after `play` finishes or at mount on a replayed launch.
- `onLayout`, `style` and `children`, as on `View`.

### `LoomSnapshotSplash.Target`

A part of the splash that `animation` moves by `id`, which is also its `nativeID`.

<p class="api-meta"><code>FunctionComponent&lt;&#123;id, style?, pointerEvents?, children&#125;&gt;</code></p>

### `LoomSnapshotSplash.presets`

Ready-made animations; each takes `{logo?: string, duration?: number}`, and `logo` defaults to `'logo'`.

<p class="api-meta"><code>fade</code>, <code>zoom</code>, <code>reveal</code>, <code>slideUp</code></p>

- `fade()`: the splash fades out. 250 ms.
- `zoom()`: the logo dips, then zooms past the screen while the background fades. 450 ms.
- `reveal()`: the logo shrinks and fades while the background grows and fades. 450 ms.
- `slideUp()`: the logo pops, then the splash slides up and away. 500 ms.

### `LoomSplashTarget`

A target's animation: keyframes by percentage (`0` to `100`, or `from` and `to`),
`{keyframes, duration?, delay?}`, or a Reanimated `Keyframe`. A keyframe sets `opacity`, `scale`,
`translateX`, `translateY` and `rotate`, flat or in `transform` form, and an optional `easing` for the
segment that ends at it (any `(t) => number`, React Native's or Reanimated's `Easing`).

## Native snapshot API

For launch code that runs before JavaScript. See [Setup](/guide/startup/setup) and [Privacy](/guide/startup/privacy).

### `Android`

<p class="api-meta"><code>LoomSnapshotEvents</code></p>

- `setLaunchKey(key)`: the route this launch replays.
- `setVariant(key)`: the app's variant, as `LoomSnapshot.setVariant`.
- `clearAll(context)`: deletes every stored snapshot.
- `addFirstFrameListener(listener)`: called when the replayed screen's first frame is drawn.

### `iOS`

<p class="api-meta"><code>RCTSurfacePresenter</code> class methods</p>

- `loomSetSnapshotLaunchKey:`: the route this launch replays.
- `loomSetSnapshotLaunchURL:`: the route, from the launch URL.
- `loomSetSnapshotVariant:`: the app's variant.
- `loomClearSnapshots`: deletes every stored snapshot.
- The `LoomSnapshotFirstFrame` notification posts when the replayed screen's first frame is drawn.

## Types

- **`LoomScreenSnapshotProps`**, **`LoomScreenPrerenderProps`**, **`LoomShellProps`**,
  **`LoomSnapshotProps`**, **`LoomSnapshotSplashProps`**, **`LoomSnapshotSplashTargetProps`**: the props
  above.
- **`LoomSnapshotCaptureOptions`**: `{sensitive?, maxAgeMs?}`.
- **`LoomSnapshotApi`**, **`LoomSnapshotStatus`**: the `LoomSnapshot` methods and what `status()` returns.
- **`LoomSplashTarget`**, **`LoomSplashKeyframes`**, **`LoomSplashKeyframe`**: a target's animation, its
  keyframes by percentage, and one keyframe.
- **`LoomSplashPreset`**, **`LoomSplashPresetOptions`**: a preset function and its `{logo?, duration?}`.
