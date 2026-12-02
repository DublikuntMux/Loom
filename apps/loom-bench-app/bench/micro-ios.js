#!/usr/bin/env node
/**
 * Renderer microbench (src/micro/Micro.tsx) on an iOS device: per case and phase (mount, paint, layout, text,
 * unmount), the median over the rounds of the main thread's, the JS thread's and all threads' CPU time inside the
 * phase (the probe's `cpu` window), and the JS commit time. Apps are run in order, rotated each round (A B A B).
 *
 *   node bench/micro-ios.js --device <devicectl id> --apps base=/path/a.app,new=/path/b.app [--runs 2]
 *        [--bundle com.loombenchapp.bench.js] [--cases text,feed]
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
  else if (key === '--cases') args.cases = value;
}
if (!args.device || !args.apps) throw new Error('--device and --apps are required');

function runOnce() {
  return new Promise(resolve => {
    const cpu = {};
    const js = {};
    let buffer = '';
    const child = spawn('xcrun', ['devicectl', 'device', 'process', 'launch', '--device', args.device, '--terminate-existing',
      '--console', args.bundle, '--', '-BenchScreen', args.cases ? `micro-warm:${args.cases}` : 'micro-warm', '-LoomJsRenderer', 'loom', '-LoomJsFold', 'YES'],
      {stdio: ['ignore', 'pipe', 'pipe']});
    const finish = () => {
      clearTimeout(timer);
      try { child.kill('SIGINT'); } catch {}
      try {
        execFileSync('xcrun', ['devicectl', 'device', 'process', 'terminate', '--device', args.device, '--bundle-identifier', args.bundle], {stdio: 'ignore', timeout: 30_000});
      } catch {}
      resolve({cpu, js});
    };
    const timer = setTimeout(finish, 300_000);
    const onData = chunk => {
      buffer += chunk.toString();
      const parts = buffer.split('\n');
      buffer = parts.pop();
      for (const line of parts) {
        let m = line.match(/cpu label=(\S+) (\d+) (\S+) mainMs=(\d+) jsMs=(\d+) totalMs=(\d+)/);
        if (m) {
          (cpu[`${m[1]} ${m[3]}`] ??= []).push({main: +m[4], js: +m[5], total: +m[6]});
        }
        m = line.match(/\[micro\] js (\S+) \d+ (\S+) \{"rows":\d+,"jsMs":([\d.]+)/);
        if (m) (js[`${m[1]} ${m[2]}`] ??= []).push(+m[3]);
        if (line.includes('[micro] done')) finish();
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
  });
}

const median = values => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : NaN;
};

(async () => {
  const samples = {};
  for (let run = 0; run < args.runs; run++) {
    const order = run % 2 === 0 ? args.apps : [...args.apps].reverse();
    for (const [name, path] of order) {
      execFileSync('xcrun', ['devicectl', 'device', 'install', 'app', '--device', args.device, path], {stdio: 'ignore'});
      const {cpu, js} = await runOnce();
      console.log(`run ${run} ${name}: ${Object.keys(cpu).length} phases`);
      for (const [key, list] of Object.entries(cpu)) {
        const s = ((samples[key] ??= {})[name] ??= {main: [], js: [], total: [], commit: []});
        // Round 0 is a warm-up: dropped.
        for (const entry of list.slice(1)) {
          s.main.push(entry.main);
          s.js.push(entry.js);
          s.total.push(entry.total);
        }
        s.commit.push(...(js[key] ?? []).slice(1));
      }
    }
  }
  const names = args.apps.map(([name]) => name);
  const header = ['case phase', ...names.flatMap(n => [`${n} main`, `${n} js`, `${n} all`, `${n} commit`])];
  const rows = [`| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`];
  for (const [key, byApp] of Object.entries(samples)) {
    const cells = names.flatMap(n => {
      const s = byApp[n];
      return s ? [median(s.main), median(s.js), median(s.total), median(s.commit).toFixed(1)] : ['-', '-', '-', '-'];
    });
    rows.push(`| ${key} | ${cells.join(' | ')} |`);
  }
  console.log('\n' + rows.join('\n'));
})().catch(error => {
  console.error(error);
  process.exit(1);
});
