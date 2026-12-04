---
aside: false
---

# Setup

This page turns snapshots on, saves a first screen and names the launch. Read it when you add
snapshots to an app.

## Turn them on

Snapshots need the [Loom JS renderer](/guide/js-renderer/setup) (`jsRenderer: "loom"`): it records
the screen for `capture`, and it is what lets React adopt the replayed views. Under ReactFabric,
`capture` does nothing. Then set `snapshot`:

| Platform | How                                                                                                                                            |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Expo     | `["react-native-loom", {"snapshot": true}]` in the config plugins                                                                              |
| Android  | `<meta-data android:name="loom.snapshot" android:value="true"/>` in the manifest, or `adb shell setprop debug.loom.snapshot 1` while debugging |
| iOS      | `snapshot` in the `Loom` dictionary of `Info.plist`, or the `-LoomSnapshot YES` launch argument while debugging                                |

The setting is read at startup. `snapshotTrace` is switched on the same way
(`debug.loom.snapshot_trace`, `LoomSnapshotTrace`); see [Debugging](/guide/snapshots/debugging).

## Capture the screen

Save the screen once it shows its content, on every launch:

```js
import {LoomSnapshot} from 'react-native-loom';

<LoomSnapshot route="home">
  <HomeScreen />
</LoomSnapshot>
```

`route` names the screen (the route key). The component captures the screen once, `delay` ms after
it mounts (default 500), and renders only its children. Every `LoomShell` inside it shows as
placeholders on the replayed launch. For full control, call `LoomSnapshot.capture('home')` yourself,
for example in an effect that runs when the first screen has its data.

Render it (or call `capture`) unconditionally. On a launch that was replayed, it does nothing. On any other launch it saves the screen, which refreshes a snapshot that
expired, was dropped, or belongs to another environment.

| Prop or option    | Effect                                                                                                               |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- |
| `maxAgeMs`        | How long the snapshot stays valid. Default 24 hours (`0` also means 24 hours). An older one is a miss and is deleted |
| `sensitive: true` | Do not save this screen                                                                                              |

Recording starts with the first render and stops on its own after 20,000 nodes or 20 seconds, so an
app that never calls `capture` does not keep recording.

## Name the launch

A snapshot is looked up by the launch key, which says which screen this launch opens.

| Platform | Launch key, first match wins                                                                                                                                                                                                     |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Android  | `LoomSnapshotEvents.setLaunchKey(key)` called before the first surface starts, then the launching Intent's data URI, then `default`                                                                                              |
| iOS      | `+[RCTSurfacePresenter loomSetSnapshotLaunchKey:]` before the first surface starts, then the `LoomSnapshotLaunchKey` user default (launch argument `-LoomSnapshotLaunchKey <key>`), then the launching deep link, then `default` |

An app with one launch screen needs none of this: every launch uses `default`. An app that opens
different screens from deep links gets one snapshot per link automatically.

On iOS, a scene-based app passes its URL with `+[RCTSurfacePresenter loomSetSnapshotLaunchURL:]`
from `scene:willConnectToSession:options:`.

The route key you pass to `capture` is the name the snapshot is stored under; the launch key picks
which stored route a launch replays.

## How many files

The store keeps at most 16 files, and a route keeps at most 4 environments. An environment is the
combination of app version, build number, OS version (`Platform.Version`: the iOS system version,
the Android API level), color scheme, variant, locale, font scale and window size (rounded to 1 dp). The least recently used file goes first.

An app that draws its own theme can share one snapshot between light and dark with the
`snapshotIgnoreSystemScheme` setting (Expo option `snapshotIgnoreSystemScheme`,
`debug.loom.snapshot_ignore_system_scheme` on Android, the `Loom` dictionary on iOS).

## Next

- [LoomShell](/guide/snapshots/loomshell) for screens made of data.
- [Bundled snapshots](/guide/snapshots/bundled) for the first launch after an install.
