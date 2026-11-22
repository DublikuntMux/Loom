#!/usr/bin/env node
/**
 * Fiber-block benchmark (phase 0): fabric-js, loom-js with blocks off, loom-js with blocks on, on the
 * Legend List scroll and the heavy mount, A B C A B C (two passes). Per commit, median and p90.
 *
 *   node bench/blocks.js --device <serial> [--no-install] [--out file] [--report]
 */
const {spawnSync} = require('child_process');
const fs = require('fs');
const path = require('path');

const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) => (a.startsWith('--') ? [a.slice(2), all[i + 1]?.startsWith('--') || all[i + 1] === undefined ? true : all[i + 1]] : [])).filter(e => e.length));
const device = args.device || process.env.ANDROID_SERIAL;
const out = args.out || path.join(__dirname, '..', '..', '..', '.local', 'bench', 'real-world', `blocks-${new Date().toISOString().slice(0, 10)}.jsonl`);
const COLUMNS = ['step', 'recon', 'host', 'entry', 'inline', 'total', 'calls', 'jsiOps', 'ops', 'read', 'submit', 'fibNew', 'fibUpd'];
const BENCHES = [
  {name: 'legend scroll', base: 'commits-legend', label: 'legend-scroll'},
  {name: 'flat scroll', base: 'commits-flat', label: 'flat-scroll'},
  {name: 'update burst', base: 'commits-burst', label: 'update-burst'},
  {name: 'heavy mount, cold', base: 'commits-heavy', label: 'heavy-cold'},
  {name: 'heavy mount, warm', base: 'commits-heavy', label: 'heavy-warm'},
];

function run(variants, suites, install) {
  spawnSync('node', [path.join(__dirname, 'run.js'), '--platform', 'android', '--device', device, '--variants', variants, '--suites', suites, '--rounds', '1', '--timeout', '240', '--out', out, ...(install ? [] : ['--no-install'])], {stdio: 'inherit'});
}

if (!args.report) {
  fs.rmSync(out + '.profile.jsonl', {force: true});
  for (const pass of [1, 2]) {
    const install = !args['no-install'] && pass === 1;
    run('fabric-prof,loom-prof', 'commits-legend;commits-flat;commits-burst;commits-heavy', install);
    run('loom-prof', 'commits-legend-blocks;commits-heavy-blocks', false);
    run('loom-prof', 'commits-legend-w1;commits-flat-w1;commits-burst-w1;commits-heavy-w1', false);
  }
}

// arm -> label -> rows
const data = {};
for (const line of fs.readFileSync(out + '.profile.jsonl', 'utf8').split('\n').filter(Boolean)) {
  const {variant, suite, lines} = JSON.parse(line);
  for (const l of lines) {
    const m = l.match(/\[bench\] commits (\S+) (\d+) (\[.*\])/);
    if (!m) continue;
    const arm = variant === 'fabric-prof' ? 'fabric' : suite.endsWith('-blocks') ? 'loom blocks on' : suite.endsWith('-w1') ? 'loom w1' : 'loom blocks off';
    ((data[arm] ??= {})[m[1].replace(/-blocks$/, '').replace(/-w1$/, '')] ??= []).push(...JSON.parse(m[3]));
  }
}
const q = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0;
};
const f = v => (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2));
const ARMS = ['fabric', 'loom blocks off', 'loom blocks on', 'loom w1'];
for (const b of BENCHES) {
  console.log(`\n## ${b.name}`);
  const stat = {};
  for (const arm of ARMS) {
    const rows = data[arm]?.[b.label] ?? [];
    stat[arm] = {n: rows.length};
    for (const [i, c] of COLUMNS.entries()) {
      const col = rows.map(r => r[i]);
      stat[arm][c] = {median: q(col, 0.5), p90: q(col, 0.9), sum: col.reduce((a, x) => a + x, 0)};
    }
  }
  console.log('| per commit (median / p90) | fabric-js | loom off | loom blocks | loom W1 | W1 / fabric | W1 / off |');
  console.log('|---|---|---|---|---|---|---|');
  console.log(`| commits | ${ARMS.map(a => stat[a].n).join(' | ')} | | |`);
  for (const c of ['recon', 'host', 'entry', 'total', 'fibNew', 'fibUpd', 'calls', 'jsiOps', 'ops']) {
    const cell = a => `${f(stat[a][c].median)} / ${f(stat[a][c].p90)}`;
    const ratio = (x, y) => (stat[y][c].median > 0 ? (stat[x][c].median / stat[y][c].median).toFixed(2) : '-');
    console.log(`| ${c} | ${ARMS.map(cell).join(' | ')} | ${ratio('loom w1', 'fabric')} | ${ratio('loom w1', 'loom blocks off')} |`);
  }
  console.log('| **sum (ms)** | fabric | loom off | loom blocks | loom W1 | W1 / fabric | W1 / off |');
  for (const c of ['recon', 'host', 'entry', 'total', 'fibNew', 'fibUpd']) {
    const sum = a => stat[a][c].sum;
    console.log(`| ${c} | ${ARMS.map(a => f(sum(a))).join(' | ')} | ${sum('fabric') > 0 ? (sum('loom w1') / sum('fabric')).toFixed(2) : '-'} | ${sum('loom blocks off') > 0 ? (sum('loom w1') / sum('loom blocks off')).toFixed(2) : '-'} |`);
  }
}
