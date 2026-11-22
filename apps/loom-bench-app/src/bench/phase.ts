/**
 * Profiling builds only: per-commit phases of a JS render. The reconciler bundles are patched
 * at profiling-build time to call these hooks around the render passes and `commitRoot`
 * (see the build note in bench/README.md); nothing here runs in a timing build.
 */
type Phase = {render: number; commit: number; entry: number; inline: number};
type Clock = () => number[];

declare const performance: {now(): number};
const now = () => performance.now();

const g = globalThis as {
  __loomPhase?: unknown;
  nativeFabricUIManager?: {loomProfileClock?: Clock};
};

const records: Phase[] = [];
let renderStart = 0;
let renderTotal = 0;
let commitStart = 0;
let before: number[] = [0, 0, 0];

function clock(): number[] {
  return g.nativeFabricUIManager?.loomProfileClock?.() ?? [0, 0, 0];
}

g.__loomPhase = {
  renderBegin() {
    renderStart = now();
  },
  renderEnd() {
    renderTotal += now() - renderStart;
  },
  commitBegin() {
    commitStart = now();
    before = clock();
  },
  commitEnd() {
    const after = clock();
    const inline = after[2] - before[2];
    records.push({
      render: renderTotal,
      commit: now() - commitStart,
      // The binding entry on the JS thread, without the core's inline apply.
      entry: after[0] - before[0] + (after[1] - before[1]) - inline,
      inline,
    });
    renderTotal = 0;
  },
};

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? 0 : sorted[Math.floor(sorted.length / 2)];
};

/** The commits that reached the binding since the last call: count, totals and medians (ms). */
export function takePhases() {
  const reached = records.filter(record => record.entry > 0 || record.inline > 0);
  records.length = 0;
  const field = (name: keyof Phase) => reached.map(record => record[name]);
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const summary: Record<string, {sum: number; median: number}> = {};
  for (const name of ['render', 'commit', 'entry', 'inline'] as const) {
    summary[name] = {sum: sum(field(name)), median: median(field(name))};
  }
  summary.total = {
    sum: sum(reached.map(record => record.render + record.commit)),
    median: median(reached.map(record => record.render + record.commit - record.inline)),
  };
  return {n: reached.length, phases: summary};
}
