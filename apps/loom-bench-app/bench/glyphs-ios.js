#!/usr/bin/env node
/**
 * Text stress screen (src/micro/Glyphs.tsx) on an iOS device: per app, the 6 s window's frames (p50/p90/p99, over
 * 32 ms, missed) and main, JS and all-thread CPU. Apps run in order, rotated each run (A B, B A).
 *
 *   node bench/glyphs-ios.js --device <devicectl id> --apps a=/path/a.app,b=/path/b.app [--runs 2]
 *        [--bundle com.loombenchapp.bench.js]
 */
const {execFileSync, spawn} = require('child_process');

const args = {runs: 2, bundle: 'com.loombenchapp.bench.js'};
for (let i = 2; i < process.argv.length; i++) {
  const key = process.argv[i];
  const value = process.argv[++i];
  if (key === '--device') args.device = value;
  else if (key === '--apps') args.apps = value.split(',').map(entry => entry.split('='));
  else if (key === '--runs') args.runs = Number(value);
  else if (key === '--bundle') args.bundle = value;
}
if (!args.device || !args.apps) throw new Error('--device and --apps are required');

function runOnce() {
  return new Promise(resolve => {
    const out = {};
    let buffer = '';
    const child = spawn('xcrun', ['devicectl', 'device', 'process', 'launch', '--device', args.device, '--terminate-existing',
      '--console', args.bundle, '--', '-BenchScreen', 'glyphs', '-LoomJsRenderer', 'loom', '-LoomJsFold', 'YES'],
      {stdio: ['ignore', 'pipe', 'pipe']});
    const finish = () => {
      clearTimeout(timer);
      try { child.kill('SIGINT'); } catch {}
      try {
        execFileSync('xcrun', ['devicectl', 'device', 'process', 'terminate', '--device', args.device, '--bundle-identifier', args.bundle], {stdio: 'ignore', timeout: 30_000});
      } catch {}
      resolve(out);
    };
    const timer = setTimeout(finish, 60_000);
    const onData = chunk => {
      buffer += chunk.toString();
      const parts = buffer.split('\n');
      buffer = parts.pop();
      for (const line of parts) {
        let m = line.match(/frames label=glyphs n=(\d+) p50=([\d.]+) p90=([\d.]+) p99=([\d.]+) max=([\d.]+) over32=(\d+) missed=(\d+)/);
        if (m) Object.assign(out, {frames: +m[1], p50: +m[2], p90: +m[3], p99: +m[4], over32: +m[6], missed: +m[7]});
        m = line.match(/cpu label=glyphs mainMs=(\d+) jsMs=(\d+) totalMs=(\d+)/);
        if (m) Object.assign(out, {main: +m[1], js: +m[2], all: +m[3]});
        if (line.includes('[glyphs] done')) setTimeout(finish, 300);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
  });
}

(async () => {
  const rows = ['| run | app | frames | p50 | p90 | p99 | over 32 ms | missed | main ms | JS ms | all ms |', '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |'];
  for (let run = 0; run < args.runs; run++) {
    const order = run % 2 === 0 ? args.apps : [...args.apps].reverse();
    for (const [name, path] of order) {
      execFileSync('xcrun', ['devicectl', 'device', 'install', 'app', '--device', args.device, path], {stdio: 'ignore'});
      const r = await runOnce();
      const row = `| ${run} | ${name} | ${r.frames ?? '-'} | ${r.p50 ?? '-'} | ${r.p90 ?? '-'} | ${r.p99 ?? '-'} | ${r.over32 ?? '-'} | ${r.missed ?? '-'} | ${r.main ?? '-'} | ${r.js ?? '-'} | ${r.all ?? '-'} |`;
      console.log(row);
      rows.push(row);
    }
  }
  console.log('\n' + rows.join('\n'));
})().catch(error => {
  console.error(error);
  process.exit(1);
});
