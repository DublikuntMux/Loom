#!/usr/bin/env node
/**
 * The list benchmark on an iOS device: the same screens as loomlist-bench.js (Android), the same arms, and a scripted
 * scroll the app drives itself (`-BenchListScroll 1`, BenchProbe.mm `LoomListScroller`: no XCTest, no touch
 * injection), identical for every list.
 *
 *   node bench/loomlist-bench-ios.js --device <devicectl id> [--bundle com.loombenchapp.bench.js|.on]
 *        [--scenarios feed,chat,grid,masonry] [--arms loom,flash] [--rounds 2] [--out /Volumes/Data/loomlist-ios]
 *
 * One run = a cold launch into the arm's screen with the console attached; 1.5 s after the screen's first frame the
 * probe scrolls the screen's main list (6 s) inside a measurement window and prints `frames label=listscroll` (display
 * link intervals: p50/p90/p99/max, frames over 32 ms, missed frames) and `cpu label=listscroll` (main thread, JS
 * thread, all threads). Rounds alternate the arm order. Each run writes one JSONL line; a table is printed and saved.
 */

'use strict';

const {spawn, execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const SCENARIOS = {
  feed: {arms: ['loom', 'legend', 'flash', 'flat'], routes: {loom: 'loomlist-feed-loom', legend: 'loomlist-feed-legend', flash: 'loomlist-feed-flash', flat: 'loomlist-feed-flat'}},
  chat: {arms: ['loom', 'legend', 'flash', 'flat'], routes: {loom: 'loomlist-chat-loom', legend: 'loomlist-chat-legend', flash: 'loomlist-chat-flash', flat: 'loomlist-chat-flat'}},
  grid: {arms: ['loom', 'flash'], routes: {loom: 'loomlist-grid-loom', flash: 'loomlist-grid-flash'}},
  masonry: {arms: ['loom', 'flash'], routes: {loom: 'loomlist-masonry-loom', flash: 'loomlist-masonry-flash'}},
};

function parseArgs(argv) {
  const out = {device: null, bundle: 'com.loombenchapp.bench.js', scenarios: ['feed', 'chat', 'grid', 'masonry'], rounds: 2, out: '/Volumes/Data/loomlist-ios'};
  for (let i = 2; i < argv.length; i++) {
    const key = argv[i];
    const value = () => argv[++i];
    if (key === '--device') out.device = value();
    else if (key === '--bundle') out.bundle = value();
    else if (key === '--scenarios') out.scenarios = value().split(',');
    else if (key === '--arms') out.arms = value().split(',');
    else if (key === '--rounds') out.rounds = Number(value());
    else if (key === '--out') out.out = value();
    else throw new Error('unknown argument ' + key);
  }
  if (!out.device) throw new Error('--device <devicectl id> is required');
  return out;
}

const args = parseArgs(process.argv);
fs.mkdirSync(args.out, {recursive: true});

function terminate() {
  try {
    execFileSync('xcrun', ['devicectl', 'device', 'process', 'terminate', '--device', args.device, '--bundle-identifier', args.bundle], {stdio: 'ignore', timeout: 30_000});
  } catch {}
}

/** One cold launch into `route`; resolves with the probe's lines once the scroll ended (or a timeout). */
function runOnce(route) {
  return new Promise(resolve => {
    const lines = [];
    let buffer = '';
    const child = spawn(
      'xcrun',
      ['devicectl', 'device', 'process', 'launch', '--device', args.device, '--terminate-existing', '--console', args.bundle, '--',
        '-BenchScreen', route, '-LoomJsRenderer', 'loom', '-LoomJsFold', 'YES', '-BenchListScroll', '1'],
      {stdio: ['ignore', 'pipe', 'pipe']},
    );
    let finished = false;
    const finish = reason => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try { child.kill('SIGINT'); } catch {}
      terminate();
      resolve({lines, reason});
    };
    const onData = chunk => {
      buffer += chunk.toString();
      const parts = buffer.split('\n');
      buffer = parts.pop();
      for (const line of parts) {
        const at = line.indexOf('LoomBench ');
        if (at < 0) continue;
        const text = line.slice(at + 'LoomBench '.length);
        lines.push(text);
        if (text.startsWith('cpu label=listscroll')) finish('done');
        if (text.startsWith('listscroll none')) finish('no scroll view');
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', () => finish('exited'));
    const timer = setTimeout(() => finish('timeout'), 45_000);
  });
}

function field(line, name) {
  const match = line != null ? line.match(new RegExp('\\b' + name + '=([\\d.]+)')) : null;
  return match ? Number(match[1]) : null;
}

function parseRun(scenario, arm, route, {lines, reason}) {
  const frames = lines.find(line => line.startsWith('frames label=listscroll'));
  const cpu = lines.find(line => line.startsWith('cpu label=listscroll'));
  const start = lines.find(line => line.startsWith('listscroll start'));
  const firstWindow = lines.find(line => line.startsWith('mark list_first_window'));
  return {
    ts: new Date().toISOString(),
    scenario,
    arm,
    route,
    bundle: args.bundle,
    valid: frames != null && cpu != null,
    reason,
    scrollView: start ? (start.match(/class=(\S+)/) || [])[1] : null,
    firstWindowMs: field(firstWindow, 't'),
    frames: field(frames, 'n'),
    p50: field(frames, 'p50'),
    p90: field(frames, 'p90'),
    p99: field(frames, 'p99'),
    max: field(frames, 'max'),
    over32: field(frames, 'over32'),
    missed: field(frames, 'missed'),
    mainMs: field(cpu, 'mainMs'),
    jsMs: field(cpu, 'jsMs'),
    totalMs: field(cpu, 'totalMs'),
  };
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const variant = args.bundle.split('.').pop();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const jsonl = path.join(args.out, `loomlist-ios-${variant}-${stamp}.jsonl`);
  const rows = [];
  for (const scenario of args.scenarios) {
    const def = SCENARIOS[scenario];
    for (let round = 0; round < args.rounds; round++) {
      const arms = def.arms.filter(arm => !args.arms || args.arms.includes(arm));
      for (const arm of round % 2 === 0 ? arms : arms.slice().reverse()) {
        const row = parseRun(scenario, arm, def.routes[arm], await runOnce(def.routes[arm]));
        rows.push(row);
        fs.appendFileSync(jsonl, JSON.stringify(row) + '\n');
        console.log(`${row.valid ? 'ok ' : 'BAD'} ${scenario}/${arm} frames=${row.frames ?? '-'} p99=${row.p99 ?? '-'} missed=${row.missed ?? '-'} main=${row.mainMs ?? '-'} js=${row.jsMs ?? '-'} (${row.reason}, ${row.scrollView ?? '-'})`);
        await sleep(1500);
      }
    }
  }
  const mean = values => (values.length ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10 : '-');
  const table = [
    '| scenario/arm | runs | frames | p50 ms | p90 ms | p99 ms | max ms | over 32 ms | missed | main ms | JS ms | all threads ms |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];
  for (const scenario of args.scenarios) {
    for (const arm of SCENARIOS[scenario].arms.filter(arm => !args.arms || args.arms.includes(arm))) {
      const group = rows.filter(row => row.scenario === scenario && row.arm === arm && row.valid);
      const avg = key => mean(group.map(row => row[key]).filter(value => value != null));
      table.push(`| ${scenario}/${arm} | ${group.length} | ${avg('frames')} | ${avg('p50')} | ${avg('p90')} | ${avg('p99')} | ${avg('max')} | ${avg('over32')} | ${avg('missed')} | ${avg('mainMs')} | ${avg('jsMs')} | ${avg('totalMs')} |`);
    }
  }
  const markdown = jsonl.replace(/\.jsonl$/, '.md');
  fs.writeFileSync(markdown, `# LoomList iOS ${args.bundle} ${stamp}\n\n${table.join('\n')}\n`);
  console.log('\n' + table.join('\n') + `\n\nSaved ${jsonl} and ${markdown}`);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
