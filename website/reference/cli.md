# CLI

## App commands

Run from your app's root.

| Command | What it does |
|---|---|
| `loom materialize [--force] [--out <dir>]` | Builds `node_modules/.loom/react-native`: the installed `react-native` with Loom's overrides applied. Runs automatically from the Gradle, CocoaPods and Metro integrations |
| `loom validate` | Checks Loom's overrides against the installed `react-native` |
| `loom validate --listing` | Checks only that every file in Loom's `src/` is listed in `overrides.json`; needs no `react-native` |

## Other entry points

| Entry | What it does |
|---|---|
| `react-native-loom/integration/metro` | `withLoom(config, __dirname)` for `metro.config.js`: materializes, maps `react-native` to the materialized tree and resolves the JS renderer's own `react-reconciler` |
| `react-native-loom/babel-plugin-loom-signals` | Babel plugin for [signals](/guide/signals); acts only in files that start with `"use loom"` |
| `react-native-loom` (Expo config plugin) | `plugins: [["react-native-loom", {...}]]`; options `renderer`, `js`, `jsRenderer`, `compileFromSource`, `releaseProfiling` ([Getting started](/guide/getting-started#expo)) |

## Maintainer commands

Run in the Loom repository.

| Command | What it does |
|---|---|
| `loom status [--files]` | Overrides by area, and lines carried (`--files`: per-file divergence from upstream) |
| `loom diff [path...]` | Unified diff of overrides against upstream (path substrings) |
| `loom add <path> [--area a]` | Start overriding an upstream file |
| `loom add --platform <path>` | Register a new Loom-only file |
| `loom upgrade --to <version> [--dry-run]` | 3-way merge the overrides onto a new React Native release (`--dry-run` reports and writes nothing) |
| `loom overlay --monorepo <dir> [--no-rn-tester]` | Write the overrides into a react-native checkout |
| `loom import-fork --fork <dir> --base <sha> [--version v]` | Capture a checkout's changes back into overrides (the inverse of `overlay`) |

`overlay` also writes the Android unit tests and the rn-tester benchmarks into the checkout.
`--upstream <dir>` makes a command use that `react-native` package instead of fetching one from
npm. `loom status` is the headline metric for shrinking the patch surface.

See [Maintaining Loom](/architecture/maintaining) for the workflow.
