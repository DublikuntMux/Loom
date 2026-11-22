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
    run('loom-w1-prof', 'commits-legend;commits-flat;commits-burst;commits-heavy;commits-legend-blocks;commits-heavy-blocks', false);
  }
}

// arm -> label -> rows
const data = {};
for (const line of fs.readFileSync(out + '.profile.jsonl', 'utf8').split('\n').filter(Boolean)) {
  const {variant, suite, lines} = JSON.parse(line);
  for (const l of lines) {
    const m = l.match(/\[bench\] commits (\S+) (\d+) (\[.*\])/);
    if (!m) continue;
    const w1 = variant === 'loom-w1-prof';
    const blocks = suite.endsWith('-blocks');
    const arm = variant === 'fabric-prof' ? 'fabric' : variant === 'loom-fold-prof' ? 'loom fold' : w1 && blocks ? 'loom blocks+w1' : w1 ? 'loom w1' : blocks ? 'loom blocks on' : 'loom blocks off';
    ((data[arm] ??= {})[m[1].replace(/-w1$/, '').replace(/-blocks$/, '')] ??= []).push(...JSON.parse(m[3]));
  }
}
const q = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0;
};
const f = v => (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2));
const ARMS = ['fabric', 'loom blocks off', 'loom blocks on', 'loom w1', 'loom blocks+w1', 'loom fold'];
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
  console.log('| per commit (median) | fabric-js | loom | blocks | W1 | blocks+W1 | FOLD |');
  console.log('|---|---|---|---|---|---|---|');
  console.log(`| commits | ${ARMS.map(a => stat[a].n).join(' | ')} |`);
  for (const c of ['recon', 'host', 'entry', 'total', 'fibNew', 'fibUpd']) {
    console.log(`| ${c} | ${ARMS.map(a => f(stat[a][c].median)).join(' | ')} |`);
  }
  console.log('| **sum (ms)** | fabric | loom | blocks | W1 | blocks+W1 | FOLD |');
  console.log('|---|---|---|---|---|---|---|');
  for (const c of ['recon', 'host', 'entry', 'total', 'fibNew', 'fibUpd']) {
    console.log(`| ${c} | ${ARMS.map(a => f(stat[a][c].sum)).join(' | ')} |`);
  }
  const t = a => stat[a].total.sum;
  console.log(`total / fabric: loom ${(t('loom blocks off') / t('fabric')).toFixed(2)}, blocks ${(t('loom blocks on') / t('fabric')).toFixed(2)}, W1 ${(t('loom w1') / t('fabric')).toFixed(2)}, blocks+W1 ${(t('loom blocks+w1') / t('fabric')).toFixed(2)}, FOLD ${(t('loom fold') / t('fabric')).toFixed(2)}; FOLD / W1 ${(t('loom fold') / t('loom w1')).toFixed(2)}; W1 / loom ${(t('loom w1') / t('loom blocks off')).toFixed(2)}, blocks+W1 / W1 ${(t('loom blocks+w1') / t('loom w1')).toFixed(2)}`);
}
