---
aside: false
---

# Debugging

::: warning Experimental
First-screen snapshots are experimental and under development. Their behavior, APIs and stored format can change between releases. Use them with care: a snapshot is a copy of what was on screen, saved on the device. Keep private data out of it by marking such screens `sensitive`, wrapping private parts in [LoomShell](/guide/startup/loomshell), and calling `clearAll()` on logout ([Privacy](/guide/startup/privacy)).
:::

Read this page when a launch did not replay, or hydration reported a mismatch.

## DevTools

The Snapshots tab of the Loom DevTools panel (or [`LoomDevOverlay`](/reference/tools#loomdevoverlay))
lists routes, environments and the last launch's outcome, and can delete or disable a route. A
development build warns when a route is disabled after mismatches.

## Trace

Turn on `snapshotTrace` together with `snapshot` (`adb shell setprop debug.loom.snapshot_trace 1`,
or `-LoomSnapshotTrace YES` on iOS). Each step logs one `LOOM_TRACE` line to Logcat or the iOS
console:

- the load outcome (`hit`, `bundled-hit`, `no-file-for-this-environment`, `stale`, `route-disabled`,
  `bundled-disabled`, and others);
- replay timings;
- each hydration miss, with what was expected and what was found;
- adopted counts;
- route and bundled disables.

Read it with:

```sh
adb logcat -s Loom | grep LOOM_TRACE     # Android
# iOS: Console.app, or the Xcode console, filtered on LOOM_TRACE
```

A launch that replayed and hydrated:

```text
LOOM_TRACE load hit load_ms=3 outcome=hit route=home
LOOM_TRACE adopt ops applied=212
LOOM_TRACE js stale mirror removed parent=1000000042 count=3
```

The file was there, React adopted 212 replayed views, and 3 views that the first render didn't
produce were removed. A launch that didn't replay says why:

```text
LOOM_TRACE load miss load_ms=1 outcome=no-file-for-this-environment route=none
LOOM_TRACE replay skipped surface=11 reason=not-first-surface
```

Here, no file matched this environment (say you switched to dark mode since the capture). The
second line is a warm start, which never replays.

## Questions to ask

| Symptom                              | Look at                                                                                                                     |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Every launch is normal               | The load outcome: was there a file for this launch key and environment?                                                     |
| Replays, then the screen flashes     | Mismatches in the trace: what differed in the first render                                                                  |
| A route stopped replaying            | Two mismatches in a row disable it until the app version or build changes: [Misses and mismatches](/guide/startup/misses) |
| First launch after install is normal | Ship a [bundled snapshot](/guide/startup/bundled)                                                                         |
