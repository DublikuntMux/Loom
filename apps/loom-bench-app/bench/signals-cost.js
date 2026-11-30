#!/usr/bin/env node
/**
 * Report for the `signals-cost` suite: Loom signals against React state, per case, from a run.js result file.
 *
 *   node bench/signals-cost.js <run>.jsonl [--md]
 *
 * Every (case, arm) was written once per frame for 150 frames inside a native probe window, so the numbers
 * are the native probe's own: JS thread CPU (`jsMs`), UI thread CPU (`mainMs`), all threads (`totalMs`) and
 * frames. `idle` is the same loop without writes; it is the floor of the JS thread (the frame loop itself),
 * subtracted from `jsMs` to get the cost of the writes. Arms: `react` (useState), `loom` (signal bound by the
 * renderer, JS commit), `native` (signal with `{native: true}`).
 *
 * Pass condition (plan, Decision 3): for every case the Loom arms cost less JS time than the React arm and
 * no more UI thread time. UI thread time differs by run-to-run noise even between identical runs (about 5%),
 * so `no more` is judged with a 10% tolerance and the table prints the ratio.
 */
'use strict';
const fs = require('fs');

const file = process.argv[2];
if (!file) {
  console.error('usage: signals-cost.js <run>.jsonl [--md]');
  process.exit(2);
}
const rows = {};
for (const line of fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
  const r = JSON.parse(line);
  if (!/^signals-cost/.test(r.suite) || !r.valid) continue;
  const m = r.metric && r.metric.match(/^(cpu|frames)\.sc-(\w+)-(\w+)\.(\w+)$/);
  if (m) ((rows[m[2]] ??= {})[m[3]] ??= {})[`${m[1]}.${m[4]}`] = r.value;
}
const extras = {};
try {
  for (const line of fs.readFileSync(file + '.profile.jsonl', 'utf8').split('\n').filter(Boolean)) {
    for (const l of JSON.parse(line).lines) {
      const m = l.match(/\[bench\] sigcost (\{.*\})/);
      if (m) {
        const e = JSON.parse(m[1]);
        ((extras[e.case] ??= {})[e.arm] = e);
      }
    }
  }
} catch {}

const FRAMES = 150;
const idle = rows.leaf && rows.leaf.idle ? rows.leaf.idle : null;
const idleJs = idle ? idle['cpu.jsMs'] : 0;
const f = v => (Number.isFinite(v) ? (v >= 100 ? v.toFixed(0) : v.toFixed(1)) : '-');
const out = [];
out.push('| case | arm | JS thread ms (net of idle) | JS ms per write | UI thread ms | all threads ms | missed frames | renders | alloc B/write | heap B/bound view (retained) | mount alloc B/bound view | verdict |');
out.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
let allPass = true;
for (const id of ['leaf', 'siblings50', 'list200', 'style', 'parent']) {
  const c = rows[id];
  if (!c || !c.react) continue;
  const reactJs = c.react['cpu.jsMs'] - idleJs;
  const reactMain = c.react['cpu.mainMs'];
  for (const arm of ['react', 'loom', 'native', 'react2', 'loom2']) {
    const a = c[arm];
    if (!a) continue;
    const js = a['cpu.jsMs'] - idleJs;
    const main = a['cpu.mainMs'];
    let verdict = '(baseline)';
    if (arm !== 'react' && arm !== 'react2') {
      // `loom2` is the second pass of an A B A B run: it is compared with the `react2` before it.
      const base = arm === 'loom2' ? c.react2 : c.react;
      const baseJs = base['cpu.jsMs'] - idleJs;
      const baseMain = base['cpu.mainMs'];
      const jsOk = js < baseJs;
      const mainOk = main <= baseMain * 1.1;
      allPass = allPass && jsOk && mainOk;
      verdict = `${jsOk ? 'JS cheaper' : 'JS NOT cheaper'} (${(js / baseJs).toFixed(2)}x), ${mainOk ? 'UI same or less' : 'UI MORE'} (${(main / baseMain).toFixed(2)}x)`;
    }
    const e = (extras[id] || {})[arm] || {};
    out.push(`| ${id} | ${arm} | ${f(js)} | ${f(js / FRAMES)} | ${f(main)} | ${f(a['cpu.totalMs'])} | ${a['frames.missed']} | ${e.renders ?? '-'} | ${e.allocPerWrite != null ? Math.round(e.allocPerWrite) : '-'} | ${e.heapPerBoundView != null ? Math.round(e.heapPerBoundView) + (e.gcAvailable ? '' : ' (no gc: noisy)') : '-'} | ${e.mountAllocPerBoundView != null ? Math.round(e.mountAllocPerBoundView) : '-'} | ${verdict} |`);
  }
}
console.log(out.join('\n'));
console.log(`\nidle floor (frame loop only): jsMs ${f(idleJs)}, mainMs ${idle ? f(idle['cpu.mainMs']) : '-'}`);
console.log(`\nall cases pass: ${allPass}`);
