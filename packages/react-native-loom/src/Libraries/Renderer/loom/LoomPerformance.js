/**
 * `LoomPerformance`: long main-thread frames and launch timings in any build, release included.
 *
 *   LoomPerformance.start({budgetMs: 32});
 *   const {frames, dropped} = LoomPerformance.takeLongFrames(); // [{at, duration, phases: {javascript, ...}}]
 *   LoomPerformance.launchTimings(); // {first_commit: 182.4, first_mount: 190.1, ...} ms since process start
 *
 * Off until `start`: then the platform's display link runs and Loom's UI-thread work is attributed to a phase.
 */
'use strict';

const DEFAULT_BUDGET_MS = 32;

function native(name) {
  const manager = global.nativeFabricUIManager;
  const fn = manager != null ? manager[name] : undefined;
  return typeof fn === 'function' ? fn : null;
}

function requireNative(name, method) {
  const fn = native(name);
  if (fn === null) {
    throw new TypeError(`LoomPerformance.${method}: it needs the Loom renderer, which this app is not running.`);
  }
  return fn;
}

let running = false;

/** Starts recording frames longer than `budgetMs` (default 32). Returns false where the platform has no monitor. */
function start(options) {
  const budgetMs = options != null && options.budgetMs !== undefined ? options.budgetMs : DEFAULT_BUDGET_MS;
  if (typeof budgetMs !== 'number' || !Number.isFinite(budgetMs) || budgetMs <= 0) {
    throw new TypeError(
      `LoomPerformance.start: budgetMs must be a positive number of milliseconds, got ${String(budgetMs)}.`,
    );
  }
  running = requireNative('loomFrameMonitor', 'start')(budgetMs) === true;
  if (!running && __DEV__) {
    console.warn('LoomPerformance.start: this platform has no frame monitor yet; takeLongFrames() stays empty.');
  }
  return running;
}

/** Stops recording and drops what was not taken. */
function stop() {
  running = false;
  requireNative('loomFrameMonitor', 'stop')(0);
}

function isRunning() {
  return running;
}

/** The long frames since the last call, oldest first, and how many were dropped because none were taken (max 64). */
function takeLongFrames() {
  return requireNative('loomTakeLongFrames', 'takeLongFrames')();
}

/** Milliseconds from process start to each launch point this process reached. */
function launchTimings() {
  return requireNative('loomLaunchTimings', 'launchTimings')();
}

module.exports = {LoomPerformance: {start, stop, isRunning, takeLongFrames, launchTimings}};
