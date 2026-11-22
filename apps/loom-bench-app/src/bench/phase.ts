/**
 * Profiling builds only: per-commit time breakdown of a JS render. The reconciler bundles are
 * patched at profiling-build time to call these hooks around the render passes, `commitRoot` and
 * the host work (see bench/instrument-phases.js); nothing here runs in a timing build.
 *
 * Per commit, in ms, with T the time from render start to entering the shared core (inline core
 * apply excluded):
 *   recon  reconciler plus components (everything that is not host work or a binding call)
 *   host   JS host work (host config / writer / placement for loom-js; payloads, clones, child
 *          sets for fabric-js), without the binding calls made inside it
 *   entry  binding calls on the JS thread (loomCommit; createNode, clone*, appendChild*, completeRoot)
 *   inline the core's apply when it ran on the JS thread, reported separately
 */
declare const performance: {now(): number};
const now = () => performance.now();

type Clock = () => number[];
const g = globalThis as {
  __loomPhase?: unknown;
  nativeFabricUIManager?: {loomProfileClock?: Clock};
};

// Row layout of a commit record, also the column order of the emitted lines.
export const COLUMNS = ['step', 'recon', 'host', 'entry', 'inline', 'total', 'calls', 'jsiOps', 'ops', 'read', 'submit', 'fibNew', 'fibUpd'] as const;
type Row = number[];

const rows: Row[] = [];
let step = 0;
let renderStart = 0;
let renderTotal = 0;
let commitStart = 0;
let before: number[] = [];
let pending = false; // a render started since the last commit: `before` is its clock
let hostDepth = 0;
let hostStart = 0;
let hostTotal = 0;
let tagHistogram: Record<number, number[]> = {}; // fiber tag -> [new, updated with work, updated and bailed out]
let fibNew = 0;
let fibUpd = 0;
const hooks = {renderBegin: 0, commitBegin: 0, commitEnd: 0, hostBegin: 0, skipped: 0};

function clock(): number[] {
  return g.nativeFabricUIManager?.loomProfileClock?.() ?? new Array(10).fill(0);
}

g.__loomPhase = {
  renderBegin() {
    hooks.renderBegin++;
    if (!pending) {
      // Fabric calls createNode / clone* / appendChild in the render phase, so the clock starts here.
      pending = true;
      before = clock();
    }
    renderStart = now();
  },
  renderEnd() {
    renderTotal += now() - renderStart;
  },
  fiber(isNew: boolean, tag: number, bailed: boolean) {
    const hist = (tagHistogram[tag] ??= [0, 0, 0]);
    hist[isNew ? 0 : bailed ? 2 : 1]++;
    if (isNew) {
      fibNew++;
    } else {
      fibUpd++;
    }
  },
  hostBegin() {
    hooks.hostBegin++;
    if (hostDepth++ === 0) {
      hostStart = now();
    }
  },
  hostEnd() {
    if (--hostDepth === 0) {
      hostTotal += now() - hostStart;
    }
  },
  commitBegin() {
    hooks.commitBegin++;
    commitStart = now();
    if (!pending) {
      before = clock();
    }
  },
  commitEnd() {
    hooks.commitEnd++;
    const after = clock();
    const d = (i: number) => after[i] - before[i];
    const inline = d(2);
    const entry = d(0) + d(1) - inline; // all binding calls, without the inline core apply
    const insideHost = d(0) - d(3) + d(1); // binding calls made inside host work (completeRoot is outside it)
    const wall = renderTotal + (now() - commitStart);
    const host = Math.max(0, hostTotal - insideHost);
    const calls = d(6);
    if (entry > 0 || inline > 0 || calls > 0) {
      rows.push([
        step,
        wall - inline - host - entry,
        host,
        entry,
        inline,
        wall - inline,
        calls,
        d(7),
        d(8) > 0 ? d(8) : d(9), // loom: ops in the commit; fabric: createNode / clone / append calls
        d(4),
        Math.max(0, d(5) - inline),
        fibNew,
        fibUpd,
      ]);
    }
    if (!(entry > 0 || inline > 0 || calls > 0)) {
      hooks.skipped++;
    }
    pending = false;
    renderTotal = 0;
    hostTotal = 0;
    fibNew = 0;
    fibUpd = 0;
  },
  setStep(value: number) {
    step = value;
  },
  clear() {
    fibNew = 0;
    fibUpd = 0;
    pending = false;
    rows.length = 0;
    renderTotal = 0;
    hostTotal = 0;
  },
};

/** The beginWork histogram by fiber tag since the last call: [new, updated, bailed out] per tag. */
export function takeFiberLine(label: string) {
  const line = `[bench] fibers ${label} ${JSON.stringify(tagHistogram)}`;
  tagHistogram = {};
  return line;
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/** The per-commit rows since the last call, as lines of at most ~40 rows (a logcat line is cut at about 4 KB). */
export function takeCommitLines(label: string): string[] {
  const lines: string[] = [];
  for (let i = 0; i < rows.length; i += 40) {
    lines.push(`[bench] commits ${label} ${i / 40} ${JSON.stringify(rows.slice(i, i + 40).map(row => row.map(round)))}`);
  }
  rows.length = 0;
  return lines;
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? 0 : sorted[Math.floor(sorted.length / 2)];
};

/** The commits that reached the binding since the last call: count, totals and medians (ms). */
export function takePhases() {
  const reached = rows.slice();
  rows.length = 0;
  const column = (name: (typeof COLUMNS)[number]) => reached.map(row => row[COLUMNS.indexOf(name)]);
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const summary: Record<string, {sum: number; median: number}> = {};
  for (const name of ['recon', 'host', 'entry', 'inline', 'total'] as const) {
    summary[name] = {sum: sum(column(name)), median: median(column(name))};
  }
  return {n: reached.length, phases: summary, hooks: {...hooks}};
}
