#!/usr/bin/env node
/**
 * Summarizes a results JSONL: medians and ranges per (suite, screen, metric, variant), a verdict
 * per metric (faster / slower / within noise: only when the min-max ranges do not overlap), runs
 * flagged when they regress more than 5% against a baseline file, and invalid runs per cell.
 *
 *   node bench/report.js <results.jsonl> [--baseline <older.jsonl>] [--vs stock] [--md]
 */
'use strict';
const fs = require('fs');
const {median} = require('./lib/parse');

const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith('--'));
const opt = n => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : undefined);
if (!file) {
  console.error('usage: report.js <results.jsonl> [--baseline <jsonl>] [--vs stock]');
  process.exit(1);
}
const reference = opt('vs') || 'stock';

const load = f => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));

// cells: key -> {variant -> {values: [], invalid: n, runs: n}}
function aggregate(rows) {
  const cells = new Map();
  for (const r of rows) {
    const key = `${r.suite}\t${r.screen ?? ''}\t${r.metric}`;
    const cell = cells.get(key) ?? {};
    const v = (cell[r.variant] ??= {values: [], invalid: 0, runs: 0});
    v.runs++;
    if (!r.valid) v.invalid++;
    else if (Number.isFinite(r.value)) v.values.push(r.value);
    cells.set(key, cell);
  }
  return cells;
}

// Lower is better for every timing/size metric; the verdict compares ranges, not medians.
function verdict(a, b) {
  if (!a?.values.length || !b?.values.length) return '';
  const [aMin, aMax, bMin, bMax] = [Math.min(...a.values), Math.max(...a.values), Math.min(...b.values), Math.max(...b.values)];
  if (aMax < bMin) return 'faster';
  if (aMin > bMax) return 'slower';
  return 'within noise';
}

const fmt = n => (Number.isFinite(n) ? (Math.abs(n) >= 100 ? n.toFixed(0) : n.toFixed(1)) : 'n/a');
const range = v => (v?.values.length ? `${fmt(median(v.values))} (${fmt(Math.min(...v.values))}-${fmt(Math.max(...v.values))}, n=${v.values.length})` : 'n/a');

const rows = load(file);
const cells = aggregate(rows);
const variants = [...new Set(rows.map(r => r.variant))];
const meta = rows[0] || {};
const baseline = opt('baseline') ? aggregate(load(opt('baseline'))) : null;

console.log(`# ${file}\n`);
console.log(`device: ${JSON.stringify(meta.device)}  network: ${meta.network}  commit: ${meta.commit}${meta.dirty ? ' (dirty)' : ''}\n`);
console.log(`| suite | screen | metric | ${variants.join(' | ')} | verdicts vs ${reference} |`);
console.log(`|---|---|---|${variants.map(() => '---').join('|')}|---|`);
const regressions = [];
const invalidCells = [];
for (const [key, cell] of cells) {
  const [suite, screen, metric] = key.split('\t');
  if (metric === 'run') {
    // A case with no metrics at all: report only if it failed.
    for (const v of variants) if (cell[v]?.invalid) invalidCells.push(`${v} ${suite}${screen ? ':' + screen : ''}: ${cell[v].invalid}/${cell[v].runs}`);
    continue;
  }
  const verdicts = variants.filter(v => v !== reference).map(v => `${v}: ${verdict(cell[v], cell[reference]) || 'n/a'}`).join(', ');
  console.log(`| ${suite} | ${screen} | ${metric} | ${variants.map(v => range(cell[v])).join(' | ')} | ${verdicts} |`);
  for (const v of variants) {
    if (cell[v]?.invalid) invalidCells.push(`${v} ${suite}${screen ? ':' + screen : ''} ${metric}: ${cell[v].invalid}/${cell[v].runs} invalid`);
    const old = baseline?.get(key)?.[v];
    if (old?.values.length && cell[v]?.values.length) {
      const was = median(old.values);
      const now = median(cell[v].values);
      if (was > 0 && (now - was) / was > 0.05 && Math.abs(now - was) > 1) regressions.push(`${v} ${suite} ${screen} ${metric}: ${fmt(was)} -> ${fmt(now)} (+${(((now - was) / was) * 100).toFixed(0)}%)`);
    }
  }
}
if (baseline) {
  console.log(`\n## Regressions over 5% vs baseline\n`);
  console.log(regressions.length ? regressions.map(r => `- ${r}`).join('\n') : 'none');
}
console.log(`\n## Invalid runs\n`);
console.log(invalidCells.length ? [...new Set(invalidCells)].map(r => `- ${r}`).join('\n') : 'none');
