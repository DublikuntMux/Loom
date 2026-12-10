# CLI

The `loom` command ships with `react-native-loom`. Apps use it to check the install and to collect
bundled snapshots; Loom's maintainers use it to manage the overrides. Run it with `npx loom`.

## App commands

Run these from your app's root.

### `loom setup`

Configures a bare React Native app for Loom: the Android, iOS, Metro, React Native CLI and Babel
files, the build switches and the JS renderer setting, then optionally `pod install`. Expo apps use the
[config plugin](/reference/expo-plugin) instead.

```sh
npx react-native-loom setup
```

It first checks that the installed `react-native` minor matches this Loom release, then asks where
JavaScript should run. Each edit looks for one anchor in its file (the `react {}` block, the
`module.exports` statement, `</application>`, and so on) and changes only that, so files that differ
from React Native's template work too. A step whose anchor is missing changes nothing and prints the
edit to make by hand with a docs link. Every step is idempotent. It exits with 0 when everything is set
up, and 2 when a step needs a manual edit.

Options:

- **`--js main|background`**: where JavaScript runs, without asking.
- **`--js-renderer loom|fabric`**: the JS renderer. Default `loom`.
- **`--yes`**: take the defaults without asking, and run `pod install`.
- **`--skip-pods`**: don't run `pod install`.
- **`--dry-run`**: report what would change, and write nothing.

### `loom doctor`

Checks the app and writes nothing. It reports whether the installed `react-native` is one this Loom supports, whether the feature packages match Loom's version, whether `android/build.gradle` meets what the installed `react-native` itself requires (`compileSdk`, `minSdk`, build tools, NDK, read from its own `gradle/libs.versions.toml`), whether Yarn's Plug'n'Play is in the way, and whether each step of `loom setup` is applied. Each problem comes with what to do about it. It exits 1 when there is a problem, so CI can run it.

```sh
$ npx loom doctor
✗ Versions: react-native 0.80.0 is not supported by Loom 0.89.0 (it supports react-native 0.89.0)
    Upgrade react-native to 0.89.0, or install the Loom release made for react-native 0.80 if one is published.
```

Upgrading React Native itself is up to the app: Loom runs on the React Native you install and does not change the app's Gradle or Xcode setup.

### `loom validate`

Checks Loom's overrides against the installed `react-native`: the version matches, and every file
Loom patches is the one its patch was made from.

```sh
$ npx loom validate
loom: 271 overrides valid
```

Run it after installing or upgrading, or when a build fails in React Native's own files.
`--listing` checks only that every file in Loom's `src/` is listed in `overrides.json`, and needs
no `react-native`.

### `loom materialize`

Builds `node_modules/.loom/react-native`: the installed `react-native` with Loom's overrides
applied. The Gradle, CocoaPods and Metro integrations run it for you, so you rarely need it.

```sh
$ npx loom materialize
loom: node_modules/.loom/react-native is up to date
```

Options:

- **`--force`**: rebuild even when the tree is up to date.
- **`--out <dir>`**: write the tree somewhere else.

### `loom snapshot pull`

Copies the snapshots a debug build captured and writes the `manifest.json` that bundled snapshots
need ([Bundled snapshots](/guide/startup/bundled)).

```sh
npx loom snapshot pull --platform android --out loom-snapshots
npx loom snapshot pull --platform ios --out loom-snapshots --app-id com.example.app
npx loom snapshot pull --platform android --out loom-snapshots --sizes 360x800,411x915
```

Options:

- **`--platform android|ios`**, required: Android reads the files with `adb run-as`, so the build must
  be debuggable; iOS reads the booted simulator's app container.
- **`--out <dir>`**, required: where the files and `manifest.json` go.
- **`--device <id>`**: the device or simulator, when more than one is connected.
- **`--app-id <id>`**: the application ID or bundle ID, when it can't be read from the project.
- **`--sizes WxH,...`**, Android only: capture at each window size first, and warn about props that
  depend on the window.

It warns about every plain snapshot it finds, because a plain snapshot shows the content of the
account it was captured on.

### `loom snapshot diff`

Lists the props that differ between two captures of one screen at different window sizes. These are
values your code computed from the window, which a bundled snapshot will show wrongly on other sizes
until JavaScript replaces them.

```sh
npx loom snapshot diff loom-snapshots/360x800 loom-snapshots/411x915
```

## Other entry points

- **`react-native-loom/integration/metro`**: `withLoom` for `metro.config.js`. See
  [Babel and Metro](/reference/build-tools#metro).
- **`react-native-loom/babel`**: the Babel plugin. See [Babel and Metro](/reference/build-tools#babel-plugin).
- **`react-native-loom`** as an Expo config plugin: see [Expo plugin](/reference/expo-plugin).

```js
// metro.config.js
const {getDefaultConfig} = require('@react-native/metro-config');
const {withLoom} = require('react-native-loom/integration/metro');

module.exports = withLoom(getDefaultConfig(__dirname), __dirname);
```

## Maintainer commands

Run these inside the Loom repository ([Overrides model](/architecture/overrides)).

```sh
loom status                                  # overrides by area, lines carried
loom status --files                          # per-file divergence from upstream
loom diff View.js LoomList                   # unified diff of matching patches vs upstream
loom add Libraries/Text/Text.js --area text  # start overriding an upstream file
loom add --platform Libraries/Loom/New.js    # register a new Loom-only file
loom upgrade --to 0.89.1 --dry-run           # report what a 3-way merge onto a new release would do
loom upgrade --to 0.89.1                     # do it
loom overlay --monorepo ~/react-native       # write the overrides into a react-native checkout
loom import-fork --fork ~/react-native --base v0.89.0-rc.0   # and capture its changes back
```

- **`overlay` writes the tests and benchmarks too:** the Android unit tests and the rn-tester
  benchmark screens. `--no-rn-tester` leaves the benchmarks out.
- **`overlay` and `import-fork` are a lossless round trip** on a clean checkout at the upstream tag.
- **`--upstream <dir>`** makes a command use that `react-native` package instead of fetching one from
  npm.
