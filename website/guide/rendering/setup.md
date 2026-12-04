---
aside: false
---

# Turning it on

This page shows how to switch an app to the Loom JS renderer, how to check which renderer is
running, and how to compare the two. You need the Loom native renderer installed first
([Getting started](/guide/start/getting-started)).

## The setting

The JS renderer is chosen once, at startup, by the `jsRenderer` setting. It has two values: `loom`
and `fabric` (React Native's renderer). `npx react-native-loom setup` and the Expo plugin set it to
`loom`; an app that sets nothing gets `fabric`. Both renderers are in every build, so switching
needs no rebuild. It can't change while the app runs.

With Expo, set it in the config plugin:

```json
["react-native-loom", {"jsRenderer": "loom"}]
```

In a bare app, set it in the native config. On Android that is a meta-data entry in the
application's manifest:

```xml
<meta-data android:name="loom.jsRenderer" android:value="1" />
```

On iOS it is a `jsRenderer` boolean in the `Loom` dictionary of `Info.plist`.

To try it for one run without changing the build:
- on Android, run `adb shell setprop debug.loom.js_renderer loom` and cold start the app;
- on iOS, pass the launch argument `-LoomJsRenderer loom`.

These per-run values override the build's own. [Configuration](/reference/configuration) explains
the order in which Loom reads its settings.

## Checking which one runs

```js
import {Loom} from 'react-native-loom';

console.log(Loom.jsRenderer); // 'loom' or 'fabric'
```

## Requirements

The Loom JS renderer runs React 19.3 through its own copy of React's reconciler. Loom's Metro
integration checks the versions when it bundles and fails the build with a message when they don't
match. It also requires the `scheduler` package to resolve to its React Native build, which is the
default in a React Native app.

## Comparing the two renderers

Because both renderers are in the same build, an A/B comparison needs only a relaunch. On a low-end
phone, alternate the two (A, B, A, B) in one sitting rather than running all of A and then all of B:
these phones slow down by 15 to 20 percent as they warm up, which is bigger than many of the
differences you want to see.

[Benchmarks](/benchmarks) describes what Loom's own measurements record and how.
