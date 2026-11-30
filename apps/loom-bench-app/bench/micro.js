#!/usr/bin/env node
/**
 * Renderer microbench (src/micro/Micro.tsx) on an Android device: launches the app into its micro root,
 * waits for it to finish, and prints per case and phase the median over the rounds of
 *   - JS: render start to the commit's layout effect (includes the `loomCommit` call),
 *   - what the profiling build logs between the phase's begin and end lines (worker, renderer, mount).
 *
 *   node bench/micro.js --device <serial> --variant microprof [--fold 1|0] [--out file.json] [--label name]
 *
 * Needs a build with `-Ploom.profile=true` for the native columns; without it only the JS column is filled.
 */
'use strict';
const {execFileSync} = require('child_process');
const fs = require('fs');

const args = {};
for (let i = 2; i < process.argv.length; i += 2) {
  args[process.argv[i].replace(/^--/, '')] = process.argv[i + 1];
}
const serial = args.device || process.env.ANDROID_SERIAL;
const variant = args.variant || 'microprof';
const pkg = `com.loombenchapp.${variant}`;
const adb = (...a) => execFileSync('adb', ['-s', serial, ...a], {encoding: 'utf8', maxBuffer: 1 << 28});
const sleep = ms => new Promise(r => setTimeout(r, ms));

const median = values => {
  const sorted = values.filter(v => Number.isFinite(v)).sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : NaN;
};
const keyValues = text => {
  const out = {};
  for (const m of text.matchAll(/(\w+(?:\([\w]+\))?)=(-?[\d.]+)(?:\/(-?[\d.]+))?(ms)?/g)) {
    out[m[1]] = Number(m[2]);
    if (m[3] !== undefined) {
      out[m[1] + '.ms'] = Number(m[3]);
    }
  }
  return out;
};

async function run() {
  if (!args.parse) {
    adb('shell', 'setprop', 'debug.loom.js_renderer', 'loom');
    adb('shell', 'setprop', 'debug.loom.js_fold', args.fold === '0' ? '0' : '1');
    adb('logcat', '-G', '32M');
    adb('shell', 'am', 'force-stop', pkg);
    adb('logcat', '-c');
    adb('shell', 'am', 'start', '-S', '-W', '-a', 'android.intent.action.VIEW', '-d', `loombench://screen/${args.screen || 'micro'}`, '-n', `${pkg}/com.loombenchapp.MainActivity`);
    const deadline = Date.now() + Number(args.timeout || 420) * 1000;
    for (;;) {
      await sleep(5000);
      const tail = adb('logcat', '-d', '-s', 'LoomBench:I');
      // Only this launch's lines: an older run's `done` can survive `logcat -c`.
      const started = tail.lastIndexOf('[micro] started');
      if (started >= 0 && tail.indexOf('[micro] done', started) >= 0) {
        break;
      }
      if (Date.now() > deadline) {
        console.error('timed out waiting for "[micro] done"');
        break;
      }
    }
  }
  let raw = args.parse ? fs.readFileSync(args.parse, 'utf8') : adb('logcat', '-d', '-v', 'threadtime');
  const lastStart = raw.lastIndexOf('[micro] started');
  if (lastStart > 0) {
    raw = raw.slice(raw.lastIndexOf('\n', lastStart) + 1);
  }
  if (args.out && !args.parse) {
    fs.writeFileSync(args.out.replace(/\.json$/, '') + '.logcat.txt', raw);
  }

  // phase key -> rounds -> {js, worker[], renderer[], mount[], java[]}
  const phases = new Map();
  let open = null;
  let settings = null;
  for (const line of raw.split(/\r?\n/)) {
    const micro = line.match(/\[micro\] (begin|js|end|settings) ?(.*)$/);
    if (micro) {
      const [, kind, rest] = micro;
      if (kind === 'settings') {
        settings = rest;
      } else if (kind === 'begin') {
        const [name, round, phase] = rest.split(' ');
        open = {name, round: Number(round), phase, js: null, worker: [], renderer: [], mount: [], java: []};
      } else if (kind === 'js' && open) {
        const json = rest.slice(rest.indexOf('{'));
        try {
          open.js = JSON.parse(json);
        } catch {
          open.js = null;
        }
      } else if (kind === 'end' && open) {
        const key = `${open.name}/${open.phase}`;
        if (!phases.has(key)) {
          phases.set(key, []);
        }
        phases.get(key).push(open);
        open = null;
      }
      continue;
    }
    if (!open) {
      continue;
    }
    if (line.includes('LoomWorkerProfile') && line.includes('compute=')) {
      open.worker.push(keyValues(line));
    } else if (line.includes('LoomRendererProfile')) {
      open.renderer.push(keyValues(line));
    } else if (line.includes('LoomMountProfile')) {
      open.mount.push(keyValues(line));
    } else if (line.includes('LoomDirectMountProfile')) {
      open.java.push(keyValues(line));
    }
  }

  const sum = (list, field) => list.reduce((total, entry) => total + (entry[field] || 0), 0);
  const rows = [];
  for (const [key, rounds] of phases) {
    // The same phase name can run several times per round (the signal writes): they are separate samples.
    const use = rounds.filter(r => r.round > 0); // round 0 warms the code up
    const col = pick => median(use.map(pick));
    const nativeStat = (r, field) => {
      const commits = r.js && r.js.profile && r.js.profile.native;
      return Array.isArray(commits) && commits.length ? commits.reduce((total, c) => total + (c[field] || 0), 0) : NaN;
    };
    rows.push({
      phase: key,
      samples: use.length,
      rows: use[0] && use[0].js ? use[0].js.rows : NaN,
      jsMs: col(r => (r.js ? r.js.jsMs : NaN)),
      jsWriter: col(r => (r.js && r.js.profile && r.js.profile.js ? r.js.profile.js.propsMs : NaN)),
      jsFlush: col(r => (r.js && r.js.profile && r.js.profile.js ? r.js.profile.js.flushMs : NaN)),
      read: col(r => nativeStat(r, 'readMs')),
      apply: col(r => nativeStat(r, 'applyMs')),
      createProps: col(r => nativeStat(r, 'createPropsMs')),
      createNode: col(r => nativeStat(r, 'createNodeMs')),
      coreCommit: col(r => nativeStat(r, 'commitMs')),
      commits: col(r => r.worker.length),
      computeOnMain: col(r => sum(r.worker, 'computeMain')),
      compute: col(r => sum(r.worker, 'compute')),
      prepare: col(r => sum(r.renderer, 'prepare')),
      layout: col(r => sum(r.renderer, 'layout')),
      diff: col(r => sum(r.renderer, 'diff')),
      flush: col(r => sum(r.renderer, 'flush')),
      textCalls: col(r => sum(r.renderer, 'textMeasure(inPrepare)')),
      textMs: col(r => sum(r.renderer, 'textMeasure(inPrepare).ms')),
      textHits: col(r => sum(r.renderer, 'cacheHits')),
      ops: col(r => sum(r.renderer, 'ops')),
      uiMs: col(r => sum(r.worker, 'ui')),
      delivery: col(r => sum(r.worker, 'delivery')),
      batches: col(r => r.mount.length),
      encode: col(r => sum(r.mount, 'encode')),
      jniJava: col(r => sum(r.mount, 'jniJavaCall')),
      javaTotal: col(r => sum(r.java, 'totalMs')),
      javaProps: col(r => sum(r.java, 'props.ms')),
      javaPropsCalls: col(r => sum(r.java, 'props')),
      javaManager: col(r => sum(r.java, 'viewManagerUpdatePropertiesMs')),
      javaState: col(r => sum(r.java, 'state.ms')),
      javaLayout: col(r => sum(r.java, 'layout.ms')),
      javaLayoutCalls: col(r => sum(r.java, 'layout')),
      javaOther: col(r => sum(r.java, 'other.ms')),
      javaOtherCalls: col(r => sum(r.java, 'other')),
    });
  }
  const f = v => (Number.isFinite(v) ? (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)) : '-');
  const table = (title, columns) => {
    console.log(`\n### ${title}`);
    console.log('| phase | ' + columns.join(' | ') + ' |');
    console.log('|---|' + columns.map(() => '---').join('|') + '|');
    for (const row of rows) {
      console.log(`| ${row.phase} | ` + columns.map(c => f(row[c])).join(' | ') + ' |');
    }
  };
  console.log(`settings: ${settings}`);
  table('JS thread (ms)', ['samples', 'jsMs', 'jsWriter', 'jsFlush', 'read', 'apply', 'createProps', 'createNode', 'coreCommit']);
  table('Core compute (ms)', ['commits', 'computeOnMain', 'compute', 'prepare', 'layout', 'diff', 'flush', 'textCalls', 'textMs', 'textHits', 'ops']);
  table('UI thread (ms)', ['uiMs', 'delivery', 'batches', 'encode', 'jniJava', 'javaTotal', 'javaProps', 'javaPropsCalls', 'javaManager', 'javaState', 'javaLayout', 'javaLayoutCalls', 'javaOther', 'javaOtherCalls']);
  if (args.out) {
    fs.writeFileSync(args.out, JSON.stringify({label: args.label || variant, settings, rows}, null, 1));
  }
}

run().catch(error => {
  console.error(error);
  process.exit(1);
});
