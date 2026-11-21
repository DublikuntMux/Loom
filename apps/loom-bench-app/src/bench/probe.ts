// JavaScript side of the native benchmark probe (LoomBenchProbe on both platforms).
//
// Native owns every number that matters: content-in-window / content-drawn / frame-committed marks
// for views whose nativeID is `bench-ready:<id>`, touch-down times, frame metrics, CPU and memory.
// JS only arms the probe for the next screen, opens and closes measurement windows, and reports
// progress. All of it is synchronous so a timestamp is taken on the calling thread.
import {NativeModules, Platform} from 'react-native';

type Native = {
  getConfig?: () => string;
  mark?: (name: string, id: string) => void;
  arm?: (id: string) => void;
  windowStart?: (label: string, onTouch: boolean) => void;
  windowStop?: (label: string) => void;
  mem?: (label: string) => void;
  log?: (line: string) => void;
  now?: () => number;
  getLog?: () => string;
  jsThread?: () => unknown;
};

const native: Native = NativeModules.LoomBenchProbe ?? {};

export type LaunchConfig = {
  screen?: string;
  suite?: string;
  server: string;
  network?: string;
  variant?: string;
  nocache?: boolean;
  round?: number;
  jsOnMain?: boolean;
  loom?: boolean;
  platform?: string;
};

const defaultServer = Platform.OS === 'android' ? 'http://localhost:8099' : 'http://localhost:8099';

function readConfig(): LaunchConfig {
  try {
    const raw = native.getConfig?.();
    if (raw) {
      const parsed = JSON.parse(raw) as LaunchConfig;
      return {...parsed, server: parsed.server || defaultServer};
    }
  } catch {}
  return {server: defaultServer};
}

export const launchConfig: LaunchConfig = readConfig();

export function nowMs(): number {
  return native.now ? native.now() : Date.now();
}

/** A named point in time, taken natively on the calling thread. */
export function mark(name: string, id = '') {
  native.mark?.(name, id);
}

/** Tells the native probe to watch for the `bench-ready:<id>` view and mark when it is drawn. */
export function arm(id: string) {
  native.arm?.(id);
}

/** Opens a frame/CPU measurement window; with `onTouch` it starts at the next touch-down instead. */
export function windowStart(label: string, onTouch = false) {
  native.windowStart?.(label, onTouch);
}

export function windowStop(label: string) {
  native.windowStop?.(label);
}

export function memory(label: string) {
  native.mem?.(label);
}

export function log(line: string) {
  if (native.log) {
    native.log(line);
  } else {
    console.log(line);
  }
}

/** The Loom JS renderer's writer numbers and the native per-commit numbers (profiling builds only). */
export function loomProfile(label: string) {
  const take = (globalThis as {__loomProfile?: () => unknown}).__loomProfile;
  if (take) {
    // Sum the per-commit native entries: a logcat line is cut at about 4 KB.
    const profile = take() as {js: unknown; native: Array<Record<string, unknown>>};
    const sum: Record<string, number> = {commits: profile.native.length};
    const ops: Record<string, number> = {};
    for (const entry of profile.native) {
      for (const [key, value] of Object.entries(entry)) {
        if (typeof value === 'number') {
          sum[key] = (sum[key] ?? 0) + value;
        } else if (key === 'opsByCode') {
          for (const [op, count] of Object.entries(value as Record<string, number>)) {
            ops[op] = (ops[op] ?? 0) + count;
          }
        }
      }
    }
    log(`[bench] loom-profile ${label} ${JSON.stringify({js: profile.js, native: sum, ops})}`);
  }
}

export function result(payload: Record<string, unknown>) {
  log(`[bench] result ${JSON.stringify(payload)}`);
}

export function progress(payload: Record<string, unknown>) {
  log(`[bench] progress ${JSON.stringify(payload)}`);
}

/** A request for the native driver (the runner): a real touch on `target`, resolved by testID. */
export function need(payload: Record<string, unknown>) {
  log(`[bench] need ${JSON.stringify(payload)}`);
}

/** Every probe line so far (iOS keeps them in memory so a UI-test run can fetch them via the server). */
export function getLog(): string[] {
  const text = native.getLog?.();
  return text ? text.split('\n').filter(Boolean) : [];
}
