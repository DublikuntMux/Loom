#!/usr/bin/env node
/**
 * Instructions and cycles per thread (simpleperf stat) over the write phase of one signals-cost case and
 * arm, so react and loom can be compared without the CPU clock in the way (time per instruction changes
 * with the frequency governor; instruction counts do not).
 *
 *   node bench/signals-cost-instructions.js <serial> <leaf|siblings50|list200> react,loom,react,loom [seconds]
 *
 * Needs a debuggable release build (run-as is how simpleperf may attach on a user-build device):
 *   cd android && ./gradlew :app:assembleRelease -PbenchVariant=jsprofd -PbenchProfileable=1 -Ploom.js=background \
 *     -Ploom.renderer=true -Ploom.compileFromSource=true -PreactNativeArchitectures=arm64-v8a
 * and the NDK's simpleperf (arm64) pushed to /data/local/tmp/simpleperf. Each (case, arm) is one cold launch of
 * the `sc-instr-<case>-<arm>` suite (600 frames, one write per frame); counting starts one second after the
 * probe window opens and runs for `seconds` (default 6).
 */
'use strict';
const {execFileSync} = require('child_process');
const [serial, kase, armList, secondsArg] = process.argv.slice(2);
if (!serial || !kase || !armList) {
  console.error('usage: signals-cost-instructions.js <serial> <case> <arm,arm,...> [seconds]');
  process.exit(2);
}
const seconds = Number(secondsArg || 6);
const PKG = 'com.loombenchapp.jsprofd';
const adb = (...a) => execFileSync('adb', ['-s', serial, ...a], {encoding: 'utf8', maxBuffer: 1 << 26});
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function one(arm) {
  adb('shell', 'setprop', 'debug.loom.js_renderer', 'loom');
  adb('shell', 'am', 'force-stop', PKG);
  adb('logcat', '-b', 'all', '-c');
  adb('shell', 'am', 'start', '-S', '-W', '-a', 'android.intent.action.VIEW', '-d', `'loombench://suite/sc-instr-${kase}-${arm}'`, '-n', `${PKG}/com.loombenchapp.MainActivity`, '--es', 'server', 'http://localhost:8099', '--es', 'network', 'wifi');
  const pid = adb('shell', 'pidof', PKG).trim().split(/\s+/).map(Number).sort((a, b) => b - a)[0];
  for (let i = 0; i < 120; i++) {
    if (adb('logcat', '-d', '-s', 'LoomBench:I').includes(`window_start label=sc-${kase}-${arm}`)) break;
    await sleep(250);
  }
  await sleep(1000);
  adb('shell', `run-as ${PKG} cp /data/local/tmp/simpleperf ./simpleperf`);
  const out = adb('shell', `run-as ${PKG} ./simpleperf stat -p ${pid} --per-thread -e instructions,cpu-cycles --duration ${seconds} 2>&1`);
  const by = {};
  for (const line of out.split('\n')) {
    const m = line.match(/^\s*(\S+)\s+(\d+)\s+(\d+)\s+([\d,]+)\s+(\S+)/);
    if (m) (by[`${m[3]}:${m[1]}`] ??= {})[m[5]] = Number(m[4].replace(/,/g, ''));
  }
  const rows = Object.entries(by);
  const main = rows.find(([k]) => k.startsWith(`${pid}:`));
  const js = rows.filter(([k]) => /mqt_v_js|mqt_js|JavaScript|loom-js/.test(k));
  const sum = (list, ev) => list.reduce((s, [, v]) => s + (v[ev] || 0), 0);
  const worker = rows.filter(([k]) => /loom/i.test(k) && !/loom-js/.test(k));
  return {
    case: kase, arm, seconds,
    uiInstructions: main[1].instructions, uiCycles: main[1]['cpu-cycles'],
    jsInstructions: sum(js, 'instructions'), jsCycles: sum(js, 'cpu-cycles'),
    otherThreads: rows.filter(([k]) => k !== main[0] && !js.includes(rows.find(r => r[0] === k))).map(([k, v]) => [k, v.instructions]).sort((a, b) => b[1] - a[1]).slice(0, 4),
  };
}

(async () => {
  for (const arm of armList.split(',')) {
    const r = await one(arm);
    console.log(JSON.stringify(r));
    await sleep(2000);
  }
})();
