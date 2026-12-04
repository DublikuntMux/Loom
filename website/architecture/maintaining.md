# Maintaining Loom

This page is for people changing Loom itself. To use Loom in an app, see
[Getting started](/guide/start/getting-started). For how the override files work, see
[Overrides model](/architecture/overrides); for the commands, [CLI](/reference/cli).

## Requirements

- Node.js 20 or newer.
- A `react-native` checkout at the upstream tag the overrides target, for the checkout workflow
  below.

## Repository layout

```text
package.json                     workspace root (workspaces: packages/*)
packages/react-native-loom/      the published package
  overrides.json                 upstream {package, version} + one entry per file
  src/                           full-file overrides, mirroring react-native package paths
  android-tests/                 ReactAndroid/src/test/** (npm does not ship these)
  bin/loom.js                    CLI
  lib/                           manifest, materialize, validate, upgrade, import-fork,
                                 overlay, status/diff
  integration/                   android/loom.settings.gradle, ios/loom_pods.rb, metro.js
apps/loom-test-app/              React Native test app wired through the integrations
apps/loom-bench-app/             product-style benchmark app and its runner (bench/)
apps/loom-compat-app/            self-checking screens for third-party libraries
packages/react-native-loom/plugin/         Expo config plugin (app.plugin.js)
packages/react-native-loom/babel/   the Babel plugin (reactive, fold, signals, listBind)
packages/react-native-loom/hosts/headless/ headless C++ host and the core's tests
examples/rn-tester/              benchmark screens + NativeTextBenchmarkActivity patch
brand/                           logo, lockups, social preview (generate.py)
website/                         this documentation site (VitePress)
.local/                          git-ignored scratch: notes, benchmark output
```

`apps/loom-test-app`, `apps/loom-bench-app` and `apps/loom-compat-app` are deliberately not workspace
members. Each keeps its own `node_modules`, which is what `loom materialize` and the integration
helpers assume. Install each from its own directory (see its README).

## Developing against a react-native checkout

```sh
node packages/react-native-loom/bin/loom.js overlay --monorepo ~/Work/react-native
# ...hack in rn-tester...
node packages/react-native-loom/bin/loom.js import-fork --fork ~/Work/react-native --base v0.89.0-rc.0
node packages/react-native-loom/bin/loom.js validate
```

`overlay` then `import-fork` is a lossless round trip on a clean checkout at the upstream tag.

## Running the tests

```sh
cd packages/react-native-loom
node bin/loom.js validate --listing        # every file under src/ is listed (no react-native needed)
yarn test:js                               # Jest: JS renderer, signals, stores, snapshots, LoomList
yarn test:node                             # node:test: the Babel plugin, the CLI, the Expo plugin
yarn test:cpp                              # the core's C++ tests, headless
cd ../../website && npm run check-samples  # every TypeScript sample in the docs type-checks
```

- **Run Jest from `packages/react-native-loom`,** not the repository root, where the apps' copies of
  React Native collide in Jest's module map.
- **`loom validate`** without `--listing` also checks the overrides against the installed
  `react-native`.
- **The core's C++ tests** run on a desktop with the headless host
  ([Implementing a platform](/architecture/platforms#building-the-core-on-a-desktop)).
- **Device benchmarks** use `apps/loom-bench-app/bench/run.js` ([Benchmarks](/benchmarks)).

## Licensing of the overrides

Files under `packages/react-native-loom/src/` are derived from React Native (MIT, Meta
Platforms, Inc. and affiliates); see the repository's `LICENSE`.
