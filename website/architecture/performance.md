# Frame monitoring

`LoomPerformance` reports long frames by phase, launch timings and JavaScript hotspots in release builds.
This page covers what records them and what it costs when off.

## Phases

Work on the UI thread is attributed to a phase by `LoomFramePhase` scopes: `javascript`, `commit`,
`mount` and `replay`. Scopes nest exclusively: an inner phase pauses the outer one, so no time counts
twice. Whatever the UI thread did outside every scope is `other`: the app's and the platform's work.
While the monitor is off, a scope is one relaxed atomic load.

## The frame monitor

`LoomPerformance.start({budgetMs})` starts `LoomFrameMonitor`. The platform calls `onFrame` from its
display link with the frame's presentation time. A frame longer than the budget is recorded with its
duration and its time per phase. Up to 64 frames wait to be taken (`takeLongFrames()`); older ones are
dropped and counted.

The same display link (`LoomDisplayLink`) drives `transition` animations. The platform runs it only while
something is subscribed.

## Launch marks

Launch points (`first_commit`, `first_mount`, and with snapshots `snapshot_replay_begin`,
`snapshot_replay_end`, `snapshot_first_frame`, `snapshot_hydrate_end`) are recorded in milliseconds since
process start; the first time per name wins. `LoomPerformance.mark(name)` adds the app's own, and
`markReady()` sets the point the reporter calls time to interactive.

## Profiling sessions

`startProfiling` turns on three recorders at once: Hermes samples JavaScript at `sampleHz`, the frame
monitor records long frames, and commit durations are kept. `report()` ends the session and combines
them: the launch waterfall, frames by phase, slow commits, JavaScript hotspots by self and total time,
and ranked targets. The samples are also returned as a Chrome DevTools `.cpuprofile`.

## The reporter

`enableReporter` turns the same session on at launch and shows the in-app bar once the app is ready. It
is JavaScript UI over the report; nothing extra runs natively.

Code: `react/renderer/runtimescheduler/LoomFrameMonitor.h`, `react/renderer/loom/core/LoomMarks.h`,
`src/Libraries/Renderer/loom/LoomPerformance.js`.
