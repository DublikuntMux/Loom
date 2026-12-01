# Installing in a bare app

This page lists every native edit Loom needs in an app without the Expo plugin, with the version requirements. [Getting started](/guide/getting-started) is the short path. Read this page when you edit `android/` and `ios/` yourself.

::: info
Loom ships prebuilt: the Android and iOS cores are consumed from a Maven repository, so a first
build does not compile React Native. A source build (`loom.compileFromSource=true`) is still
available. A one-command install (`npx react-native-loom init`) is coming.
:::

## Requirements

- Node.js 20 or newer.
- Your app's `react-native` must be the React Native minor of your Loom release: Loom 0.89.x runs on
  React Native 0.89.x only (the peer dependency is `>=0.89.0-rc.4 <0.90.0`). Support for a new
  React Native minor comes as a new Loom minor.
  - A React Native patch release that Loom has not verified yet still works, with a warning, as
    long as it did not change any file Loom replaces. If it did, `loom materialize` stops and asks
    you to update Loom.
  - Loom's own patch numbers are independent of React Native's: Loom 0.89.4 can run on React Native
    0.89.1.
- npm, Yarn (with `nodeLinker: node-modules`) or pnpm. Yarn Plug'n'Play is not supported, because
  React Native's native builds need a `node_modules` tree.
- If you patch `react-native` (patch-package, `pnpm patch`), patches to files Loom replaces have no
  effect; `loom materialize` lists them as warnings.

## Install

```sh
npm install react-native-loom
```

## Expo

For Expo projects that use `expo prebuild`, add the config plugin
instead of editing the native files by hand. Loom needs a native build, so it does not run in Expo Go.

```sh
npx expo install react-native-loom
```

`app.json`:

```json
{"expo": {"plugins": [["react-native-loom", {"js": "main"}]]}}
```

The plugin makes the Android, iOS and Metro edits described below on every `npx expo prebuild`
(they are idempotent) and writes the switches to `android/gradle.properties` and
`ios/Podfile.properties.json`. Options, all optional: `renderer` (default `true`), `js`
(`"main"` or `"background"`, default `"background"`), `compileFromSource` (default `false`),
`releaseProfiling` (default `false`), `jsRenderer` and the snapshot options. See
[Expo plugin options](/reference/expo-plugin) for every option. Run `prebuild` again after changing one.

Loom 0.89 needs React Native 0.89. The latest Expo SDK (58) pins React Native 0.88.1 and its
template does not compile on 0.89, so Expo support is blocked on the SDK, not on Loom. The plugin
steps on this page are written for an Expo SDK that targets React Native 0.89.

## Android

`android/settings.gradle`:

```groovy
apply from: file("../node_modules/react-native-loom/integration/android/loom.settings.gradle")
```

or, in `android/settings.gradle.kts`:

```kotlin
apply(from = file("../node_modules/react-native-loom/integration/android/loom.settings.gradle"))
```

That runs `loom materialize` and, by default, replaces `react-android` / `react-native` with Loom's
prebuilt `io.github.ammarahm-ed:react-android` from Maven Central (`LOOM_MAVEN_REPOSITORY`
replaces the repository, with a warning in the build log). The repository is added to
`dependencyResolutionManagement`, so it works with any `repositoriesMode`.
Hermes and everything else keep React Native's coordinates. With `loom.compileFromSource=true` it
includes the materialized tree as a composite build instead, and substitutes `react-android` /
`react-native` with `:packages:react-native:ReactAndroid` and `hermes-android` / `hermes-engine`
with `:packages:react-native:ReactAndroid:hermes-engine`.

`android/app/build.gradle`, pointing the React Native Gradle plugin at Loom's tree:

```groovy
react {
  reactNativeDir = file("../node_modules/.loom/react-native")
}
```

Then pick a configuration in `android/gradle.properties`. `loom materialize` copies these into the
materialized tree, because an included Gradle build cannot see the app's `gradle.properties`
(see [Configuration](/reference/configuration)):

```properties
# JavaScript on the main thread: instant updates
loom.renderer=true
loom.js=main
```

The four switches (`loom.renderer`, `loom.js`, `loom.compileFromSource`,
`loom.releaseProfiling`) are the same on iOS.

## iOS

`ios/Podfile`:

```ruby
require_relative '../node_modules/react-native-loom/integration/ios/loom_pods'
require File.join(Loom.react_native_path(__dir__), 'scripts/react_native_pods')

use_react_native!(
  :path => Loom.react_native_path(__dir__),
  # ...existing options...
)
```

`Loom.react_native_path(__dir__)` reads the switches (from `ios/Podfile.properties.json` or the
environment), materializes the tree and returns its path. With the defaults the app links Loom's
prebuilt core. With `loom.compileFromSource=true` it builds React Native from source, and with
`loom.renderer=false` it returns the stock package, so React Native's own artifacts are used.

```sh
bundle exec pod install
# or, for example:
LOOM_JS=main bundle exec pod install
```

Each switch also has an exportable environment name, for CI: `loom.renderer` is `LOOM_RENDERER`,
`loom.js` is `LOOM_JS`, `loom.compileFromSource` is `LOOM_COMPILE_FROM_SOURCE`, and so on
(`env loom.js=main pod install` works too). The environment wins over `Podfile.properties.json`.

## Metro and the CLI

`metro.config.js`:

```js
const {getDefaultConfig, mergeConfig} = require('@react-native/metro-config');
const {withLoom} = require('react-native-loom/integration/metro');

module.exports = withLoom(
  mergeConfig(getDefaultConfig(__dirname), {
    // ...your config...
  }),
  __dirname,
);
```

`withLoom` materializes if needed and maps `react-native` and `react-native/*` to the
materialized tree, so JavaScript overrides such as `LayoutAnimation.js` are what gets bundled.

`react-native.config.js`:

```js
module.exports = {reactNativePath: './node_modules/.loom/react-native'};
```

## Optional features

These are off by default and need no native edits beyond the settings in
[Configuration](/reference/configuration):

| Feature                  | To turn it on                                                                                                                                                                           | Page                                  |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Loom JS renderer         | `jsRenderer` setting (Expo plugin option `jsRenderer: "loom"`). `withLoom` in `metro.config.js` already resolves its files, and `react-native-loom` installs its own `react-reconciler` | [JS renderer](/guide/js-renderer/)    |
| Folding and signal names | `react-native-loom/babel` in `babel.config.js`, and the `jsFold` setting                                                                                                                | [Folding](/guide/js-renderer/folding) |
| Loom state (signals)     | The JS renderer. No other setup                                                                                                                                                         | [Loom state](/guide/signals/)         |
| First-screen snapshots   | `snapshot` setting                                                                                                                                                                      | [Snapshots](/guide/snapshots/)        |

```js
// babel.config.js
module.exports = {
  presets: ['module:@react-native/babel-preset'],
  plugins: [['react-native-loom/babel', {fold: true, signals: true}]],
};
```

## Jest

`jest.config.js`:

```js
const {
  loomJestModuleNameMapper,
} = require('react-native-loom/integration/metro');

module.exports = {
  preset: 'react-native',
  moduleNameMapper: loomJestModuleNameMapper(__dirname),
};
```

## Check it works

```sh
npx loom validate
```

Debug builds also print main-thread blocks longer than 50 ms to the console; see
[Finding main-thread jank](/guide/jank-reporter).
