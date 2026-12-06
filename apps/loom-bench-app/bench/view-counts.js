#!/usr/bin/env node
/*
 * Compares the number of native views stock and Loom mount, per screen, by class.
 *
 *   node bench/view-counts.js --device 095986941J001178 \
 *     --stock com.loombenchapp.stock --loom com.loombenchapp.js \
 *     --screens inline,home,chats,notes,shop
 *
 * For each screen it force-stops both apps, opens the screen by deep link, waits for the frame, reads
 * `dumpsys activity top`, and counts the view-hierarchy lines of the resumed activity by class. A
 * class is compared on every screen; a nonzero difference is printed as a diff line.
 *
 * Requires only `adb`; both apps must be installed and the data server running (the screens are static
 * enough without it, but the deep link wants `--es server`).
 */
const {execFileSync} = require('child_process');

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const device = arg('device');
const stock = arg('stock', 'com.loombenchapp.stock');
const loom = arg('loom', 'com.loombenchapp.js');
const screens = arg('screens', 'inline,home,chats,notes,shop').split(',');
const server = arg('server', 'http://localhost:8099');
const waitMs = Number(arg('wait', '6000'));
const pkg = arg('pkg');
const screen = arg('screen');
if (!device) {
  console.error('usage: view-counts.js --device <adb serial> [--stock pkg] [--loom pkg] [--screens a,b]');
  process.exit(2);
}

const adb = (...args) => execFileSync('adb', ['-s', device, ...args], {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024});

function focusedHierarchy(pkg) {
  const dump = adb('shell', 'dumpsys', 'activity', 'top');
  // Tasks are separated by `TASK `; the resumed one is the screen in front.
  const blocks = dump.split(/^TASK /m).map(b => 'TASK ' + b);
  const block = blocks.find(b => b.includes(pkg) && b.includes('mResumed=true'));
  if (!block) return null;
  const start = block.indexOf('View Hierarchy:');
  return start < 0 ? null : block.slice(start).split('\n');
}

function countClasses(lines) {
  const counts = new Map();
  let total = 0;
  for (const line of lines.slice(1)) {
    const s = line.trim();
    if (!s) continue;
    const first = s.split(/\s+/)[0];
    if (first.includes('=')) continue;
    const match = /^([\w.$]+)/.exec(s);
    if (!match) continue;
    const cls = match[1].replace(/}+$/, '');
    if (!cls.includes('.')) continue;
    counts.set(cls, (counts.get(cls) || 0) + 1);
    total++;
  }
  return {counts, total};
}

const shotDir = arg('shots');

/** The apps fetch their data from the host's server through `adb reverse`; without it a screen never leaves the splash. */
function ensureReverse() {
  const port = new URL(server).port || '80';
  try {
    adb('reverse', `tcp:${port}`, `tcp:${port}`);
  } catch (e) {
    console.error(`adb reverse tcp:${port} failed: ${e.message}`);
  }
}

function measure(pkg, screen) {
  ensureReverse();
  adb('shell', 'am', 'force-stop', pkg);
  adb('shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', `loombench://screen/${screen}`,
      '-n', `${pkg}/com.loombenchapp.MainActivity`, '--es', 'server', server,
      '--ez', 'freezePresence', 'true');
  execFileSync('sleep', [String(waitMs / 1000)]);
  // A screen that has not loaded still shows the native splash view; count only once it is gone (a
  // stuck splash would otherwise give the same count for every screen).
  let lines = null;
  for (let attempt = 0; attempt < 20; attempt++) {
    lines = focusedHierarchy(pkg);
    if (lines && !lines.some(l => l.includes('RNBootSplashView'))) break;
    execFileSync('sleep', ['1']);
  }
  if (!lines || lines.some(l => l.includes('RNBootSplashView'))) {
    console.error(`${screen}: still on the splash after ${waitMs / 1000}s + 20s (data server unreachable?)`);
    return null;
  }
  execFileSync('sleep', ['2']);
  lines = focusedHierarchy(pkg);
  if (shotDir) {
    require('fs').mkdirSync(shotDir, {recursive: true});
    require('fs').writeFileSync(`${shotDir}/${pkg}-${screen}.png`, execFileSync('adb', ['-s', device, 'exec-out', 'screencap', '-p'], {maxBuffer: 64 * 1024 * 1024}));
  }
  return lines ? countClasses(lines) : null;
}

if (pkg && screen) {
  const result = measure(pkg, screen);
  if (!result) {
    console.error(`${screen}: no resumed hierarchy for ${pkg}`);
    process.exit(2);
  }
  console.log(JSON.stringify({screen, pkg, total: result.total, counts: Object.fromEntries(result.counts)}));
  process.exit(0);
}

let failures = 0;
const summary = [];
for (const screen of screens) {
  const stockResult = measure(stock, screen);
  const loomResult = measure(loom, screen);
  if (!stockResult || !loomResult) {
    console.log(`${screen}: MISSING hierarchy (stock=${!!stockResult} loom=${!!loomResult})`);
    failures++;
    continue;
  }
  const classes = new Set([...stockResult.counts.keys(), ...loomResult.counts.keys()]);
  const diffs = [];
  for (const cls of [...classes].sort()) {
    const a = stockResult.counts.get(cls) || 0;
    const b = loomResult.counts.get(cls) || 0;
    if (a !== b) diffs.push({cls, stock: a, loom: b, delta: b - a});
  }
  summary.push({screen, stockTotal: stockResult.total, loomTotal: loomResult.total, diffs});
  console.log(
      `${screen.padEnd(8)} views stock=${String(stockResult.total).padStart(4)} loom=${String(loomResult.total).padStart(4)} ` +
      `delta=${loomResult.total - stockResult.total}`);
  for (const d of diffs) {
    console.log(`  ${d.cls}  stock=${d.stock} loom=${d.loom} delta=${d.delta > 0 ? '+' : ''}${d.delta}`);
  }
  if (diffs.length) failures++;
}

console.log('');
console.log(failures === 0 ? 'PARITY: every screen has the same views' : `NOT AT PARITY: ${failures} screen(s) differ`);
process.exit(failures === 0 ? 0 : 1);
