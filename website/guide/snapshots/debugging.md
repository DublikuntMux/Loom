---
aside: false
---

# Debugging

Read this page when a launch did not replay, or hydration reported a mismatch.

## DevTools

The Snapshots tab of the Loom DevTools panel (or [`LoomDevOverlay`](/reference/api#loomdevoverlay))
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

## Questions to ask

| Symptom                              | Look at                                                                                                                     |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Every launch is normal               | The load outcome: was there a file for this launch key and environment?                                                     |
| Replays, then the screen flashes     | Mismatches in the trace: what differed in the first render                                                                  |
| A route stopped replaying            | Two mismatches in a row disable it until the app version or build changes: [Misses and mismatches](/guide/snapshots/misses) |
| First launch after install is normal | Ship a [bundled snapshot](/guide/snapshots/bundled)                                                                         |
