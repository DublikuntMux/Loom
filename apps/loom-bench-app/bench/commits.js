#!/usr/bin/env node
/**
 * Per-commit benchmark report: runs the `commits-*` suites on `fabric-prof` and `loom-prof`
 * (A B A B: two passes of both arms) and prints, per benchmark, the median and p90 of every
 * column over all commits of both passes, and the loom-js / fabric-js ratios.
 *
 *   node bench/commits.js --device <serial> [--suites commits-legend,commits-flat,...] [--no-install]
 *
 * The phase columns come from the profiling build (release, with the reconcilers instrumented by
 * the build; see the README); see bench/README.md for the column definitions.
 */
const {spawnSync} = require('child_process');
const fs = require('fs');
const path = require('path');

const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) => (a.startsWith('--') ? [a.slice(2), all[i + 1]?.startsWith('--') || all[i + 1] === undefined ? true : all[i + 1]] : [])).filter(e => e.length));
const device = args.device || process.env.ANDROID_SERIAL;
const suites = (args.suites || 'commits-legend,commits-flat,commits-burst,commits-heavy').split(',');
const out = args.out || path.join(__dirname, '..', '..', '..', '.local', 'bench', 'real-world', `commits-${new Date().toISOString().slice(0, 10)}.jsonl`);
const COLUMNS = ['step', 'recon', 'host', 'entry', 'inline', 'total', 'calls', 'jsiOps', 'ops', 'read', 'submit', 'fibNew', 'fibUpd'];

if (!args.report) {
  fs.rmSync(out + '.profile.jsonl', {force: true});
  for (const pass of [1, 2]) {
    const r = spawnSync('node', [path.join(__dirname, 'run.js'), '--platform', 'android', '--device', device, '--variants', 'fabric-prof,loom-prof', '--suites', suites.join(';'), '--rounds', '1', '--timeout', '240', '--out', out, ...(args['no-install'] || pass > 1 ? ['--no-install'] : [])], {stdio: 'inherit'});
    if (r.status !== 0) {
      console.error(`pass ${pass} failed`);
    }
  }
}

// label -> variant -> rows
const data = {};
for (const line of fs.readFileSync(out + '.profile.jsonl', 'utf8').split('\n').filter(Boolean)) {
  const {variant, suite, lines} = JSON.parse(line);
  for (const l of lines) {
    const m = l.match(/\[bench\] commits (\S+) (\d+) (\[.*\])/);
    if (!m) continue;
    const key = `${suite}/${m[1]}`;
    ((data[key] ??= {})[variant] ??= []).push(...JSON.parse(m[3]));
  }
}
const q = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0;
};
const f = v => (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2));
for (const [key, variants] of Object.entries(data)) {
  console.log(`\n## ${key}`);
  const stat = {};
  for (const [variant, rows] of Object.entries(variants)) {
    const steps = new Set(rows.map(r => r[0])).size || 1;
    stat[variant] = {n: rows.length, perStep: rows.length / steps};
    for (const [i, c] of COLUMNS.entries()) {
      if (c === 'step') continue;
      const col = rows.map(r => r[i]);
      stat[variant][c] = {median: q(col, 0.5), p90: q(col, 0.9), sum: col.reduce((a, b) => a + b, 0)};
    }
  }
  const fab = stat['fabric-prof'];
  const loom = stat['loom-prof'];
  console.log('| column | fabric-js median | fabric-js p90 | loom-js median | loom-js p90 | ratio loom/fabric (median) |');
  console.log('|---|---|---|---|---|---|');
  console.log(`| commits (per step) | ${fab?.n} (${fab ? f(fab.perStep) : '-'}) | | ${loom?.n} (${loom ? f(loom.perStep) : '-'}) | | |`);
  for (const c of COLUMNS.slice(1)) {
    const a = fab?.[c];
    const b = loom?.[c];
    const ratio = a && b && a.median > 0 ? (b.median / a.median).toFixed(2) : '-';
    console.log(`| ${c} | ${a ? f(a.median) : '-'} | ${a ? f(a.p90) : '-'} | ${b ? f(b.median) : '-'} | ${b ? f(b.p90) : '-'} | ${ratio} |`);
  }
  const tot = c => (v => (v ? f(v[c].sum) : '-'))(stat);
  console.log(`totals (ms): total fabric ${fab ? f(fab.total.sum) : '-'} / loom ${loom ? f(loom.total.sum) : '-'}; host ${fab ? f(fab.host.sum) : '-'} / ${loom ? f(loom.host.sum) : '-'}; entry ${fab ? f(fab.entry.sum) : '-'} / ${loom ? f(loom.entry.sum) : '-'}`);
}
