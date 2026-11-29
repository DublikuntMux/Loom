'use strict';

// `loom snapshot pull|diff`: copy the snapshots a debug build captured out of the app's private storage,
// describe them in a manifest (what a build ships in `loom-snapshots/`), and compare captures taken at two
// window sizes. Everything that reads files or parses text is pure; the device commands are thin wrappers.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

const WINDOW_DERIVED = 'window-derived: prefer LoomShell regions for bundled snapshots';
const NEEDS_DEBUGGABLE = 'needs a debuggable build (debug, or release with debuggable true)';
const PLAIN_BUNDLED =
  'plain snapshot (no LoomShell region): it shows the data of the account it was captured on, so bundle it only for a screen that looks the same for every user (welcome, login, onboarding)';

/** compact / medium / expanded by width in dp, the Android window size classes. */
function sizeClass(width) {
  if (width < 600) return 'compact';
  if (width < 840) return 'medium';
  return 'expanded';
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Parsed snapshot files of a directory (everything but index.json and manifest.json that parses as one). */
function readSnapshots(dir) {
  const result = [];
  for (const file of fs.readdirSync(dir).sort()) {
    if (!file.endsWith('.json') || file === 'index.json' || file === 'manifest.json') continue;
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    let snapshot = null;
    try {
      snapshot = JSON.parse(text);
    } catch {}
    if (snapshot != null && typeof snapshot.routeKey === 'string' && Array.isArray(snapshot.nodes)) {
      result.push({file, snapshot, bytes: Buffer.byteLength(text)});
    }
  }
  return result;
}

/**
 * The manifest a build ships. `index` is the store's index.json: its launchKeys map each launch key to a
 * route; a route reached by several launch keys gets one entry per key (the same file).
 */
function buildManifest(entries, index) {
  const launchKeys = index != null && index.launchKeys != null ? index.launchKeys : {};
  const files = [];
  for (const {file, snapshot, bytes} of entries) {
    const keys = Object.keys(launchKeys).filter(key => launchKeys[key] === snapshot.routeKey);
    for (const launchKey of keys) {
      files.push({
        file,
        route: snapshot.routeKey,
        launchKey,
        scheme: snapshot.scheme,
        locale: snapshot.locale,
        fontScale: snapshot.fontScale,
        // A bundled file replays only on the same OS major version (libraries render per OS version).
        osVersion: snapshot.osVersion || '',
        width: snapshot.width,
        height: snapshot.height,
        sizeClass: sizeClass(snapshot.width),
        variant: snapshot.variant || '',
        shell: snapshot.nodes.some(node => typeof node.shellId === 'string' && node.shellId !== ''),
        appVersion: snapshot.appVersion,
        buildNumber: snapshot.buildNumber,
        bytes,
      });
    }
  }
  return {version: 1, files};
}

/** Copies the snapshot files of `from` into `out` and writes `out/manifest.json`; returns the manifest. */
function writeBundle(from, out) {
  const entries = readSnapshots(from);
  fs.mkdirSync(out, {recursive: true});
  for (const {file} of entries) {
    fs.copyFileSync(path.join(from, file), path.join(out, file));
  }
  const manifest = buildManifest(entries, readJson(path.join(from, 'index.json')));
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

/**
 * One warning per bundled route and variant captured without a LoomShell region: a plain snapshot carries
 * the captured account's text and images to every user who launches on that route.
 */
function plainWarnings(manifest) {
  const seen = new Set();
  const lines = [];
  for (const entry of manifest.files) {
    if (entry.shell || seen.has(entry.file)) continue;
    seen.add(entry.file);
    const variant = entry.variant === '' ? '' : ` variant "${entry.variant}"`;
    lines.push(`${entry.route}${variant} (${entry.file}): ${PLAIN_BUNDLED}`);
  }
  return lines;
}

/** Props of every node by tree path ("0/1" = the second child of the first root child). */
function propsByPath(snapshot) {
  const byTag = new Map(snapshot.nodes.map(node => [node.tag, node]));
  const result = new Map();
  const walk = (tags, prefix) => {
    tags.forEach((tag, index) => {
      const node = byTag.get(tag);
      if (node == null) return;
      const at = prefix === '' ? String(index) : `${prefix}/${index}`;
      result.set(at, node);
      walk(node.children || [], at);
    });
  };
  walk(snapshot.rootChildren || [], '');
  return result;
}

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The props (by node path) that differ between two captures of one screen; a different tree shape is one entry. */
function diffSnapshots(a, b) {
  const left = propsByPath(a);
  const right = propsByPath(b);
  const differences = [];
  for (const [at, node] of left) {
    const other = right.get(at);
    if (other == null) continue; // a pruned tail or an extra row is not a prop
    if (node.jsType !== other.jsType) {
      differences.push({path: at, prop: '(type)', a: node.jsType, b: other.jsType});
      continue;
    }
    if (node.text !== other.text) differences.push({path: at, prop: '(text)', a: node.text, b: other.text});
    const keys = new Set([...Object.keys(node.props || {}), ...Object.keys(other.props || {})]);
    for (const key of [...keys].sort()) {
      const x = (node.props || {})[key];
      const y = (other.props || {})[key];
      if (!same(x, y)) differences.push({path: at, prop: key, a: x, b: y});
    }
  }
  return differences;
}

/** Captures of the same screen and environment except the window: they are compared with each other. */
function pairKey(snapshot) {
  return [snapshot.routeKey, snapshot.scheme, snapshot.variant || '', snapshot.locale, snapshot.fontScale].join('|');
}

/**
 * Pairs the captures of `a` (and `b`, or `a` against itself) that differ only in window size and diffs each
 * pair. Returns `[{route, sizes: ['WxH', 'WxH'], differences}]`; an empty difference list means the pair is
 * safe to bundle as it is.
 */
function diffDirectories(a, b) {
  const first = readSnapshots(a);
  const second = b == null ? first : readSnapshots(b);
  const results = [];
  const seen = new Set();
  for (const x of first) {
    for (const y of second) {
      if (x === y || pairKey(x.snapshot) !== pairKey(y.snapshot)) continue;
      if (x.snapshot.width === y.snapshot.width && x.snapshot.height === y.snapshot.height) continue;
      const id = [x.file, y.file].sort().join('+');
      if (seen.has(id)) continue;
      seen.add(id);
      results.push({
        route: x.snapshot.routeKey,
        sizes: [`${x.snapshot.width}x${x.snapshot.height}`, `${y.snapshot.width}x${y.snapshot.height}`],
        differences: diffSnapshots(x.snapshot, y.snapshot),
      });
    }
  }
  return results;
}

/** The lines `loom snapshot diff` prints (and `pull --sizes` after pulling). */
function formatDiff(results) {
  if (results.length === 0) return ['no two captures of the same screen at different sizes to compare'];
  const lines = [];
  for (const {route, sizes, differences} of results) {
    if (differences.length === 0) {
      lines.push(`${route} (${sizes.join(' vs ')}): no size-dependent props`);
      continue;
    }
    lines.push(`${route} (${sizes.join(' vs ')}): ${differences.length} prop(s) differ, ${WINDOW_DERIVED}`);
    for (const d of differences.slice(0, 40)) {
      lines.push(`  ${d.path}  ${d.prop}: ${JSON.stringify(d.a)} -> ${JSON.stringify(d.b)}`);
    }
    if (differences.length > 40) lines.push(`  ... ${differences.length - 40} more`);
  }
  return lines;
}

/** `applicationId` of android/app/build.gradle, or null. */
function androidAppId(projectRoot) {
  for (const name of ['build.gradle', 'build.gradle.kts']) {
    const file = path.join(projectRoot, 'android/app', name);
    if (!fs.existsSync(file)) continue;
    const match = /applicationId\s*=?\s*["']([^"']+)["']/.exec(fs.readFileSync(file, 'utf8'));
    if (match) return match[1];
  }
  return null;
}

/** The first literal PRODUCT_BUNDLE_IDENTIFIER of the Xcode project under ios/, or null. */
function iosBundleId(projectRoot) {
  const ios = path.join(projectRoot, 'ios');
  if (!fs.existsSync(ios)) return null;
  for (const entry of fs.readdirSync(ios)) {
    const file = path.join(ios, entry, 'project.pbxproj');
    if (!entry.endsWith('.xcodeproj') || !fs.existsSync(file)) continue;
    for (const match of fs.readFileSync(file, 'utf8').matchAll(/PRODUCT_BUNDLE_IDENTIFIER\s*=\s*"?([^";\s]+)"?\s*;/g)) {
      if (!match[1].includes('$(')) return match[1];
    }
  }
  return null;
}

/** "1080x2340,1080x2000" -> [{width, height}], or throws. */
function parseSizes(text) {
  return String(text)
    .split(',')
    .map(part => {
      const match = /^(\d+)x(\d+)$/.exec(part.trim());
      if (!match) throw new Error(`--sizes expects WxH,WxH (pixels), got "${part}"`);
      return {width: Number(match[1]), height: Number(match[2])};
    });
}

function run(command, args, options) {
  const result = spawnSync(command, args, {maxBuffer: 256 * 1024 * 1024, ...options});
  if (result.error) throw new Error(`${command}: ${result.error.message}`);
  return result;
}

function adbArgs(device, rest) {
  return device ? ['-s', device, ...rest] : rest;
}

/** Extracts the tar of `files/loom-snapshots` an Android app's `run-as` printed into a fresh temp dir. */
function pullAndroid({appId, device}) {
  const result = run('adb', adbArgs(device, ['exec-out', 'run-as', appId, 'tar', 'c', 'files/loom-snapshots']));
  if (result.status !== 0 || !result.stdout || result.stdout.length === 0) {
    const detail = String(result.stderr || '').trim();
    throw new Error(NEEDS_DEBUGGABLE + (detail ? ` (${detail})` : ''));
  }
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-pull-'));
  const extract = run('tar', ['x', '-C', temporary], {input: result.stdout});
  if (extract.status !== 0) throw new Error(`could not unpack the app's snapshot directory: ${extract.stderr}`);
  return path.join(temporary, 'files/loom-snapshots');
}

function pullIos({appId, device}) {
  const result = run('xcrun', ['simctl', 'get_app_container', device || 'booted', appId, 'data']);
  if (result.status !== 0) throw new Error(`simctl get_app_container failed: ${String(result.stderr).trim()}`);
  const dir = path.join(String(result.stdout).trim(), 'Library/Caches/loom-snapshots');
  if (!fs.existsSync(dir)) throw new Error(`no snapshots at ${dir}: run the app with snapshots on and call LoomSnapshot.capture`);
  return dir;
}

/** Android: runs the app once per window size (`wm size`), resets the size, so each capture lands in the store. */
function captureSizes({appId, device, sizes, waitSeconds}) {
  try {
    for (const {width, height} of sizes) {
      run('adb', adbArgs(device, ['shell', 'wm', 'size', `${width}x${height}`]));
      run('adb', adbArgs(device, ['shell', 'am', 'force-stop', appId]));
      run('adb', adbArgs(device, ['shell', 'monkey', '-p', appId, '-c', 'android.intent.category.LAUNCHER', '1']));
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitSeconds * 1000);
    }
  } finally {
    run('adb', adbArgs(device, ['shell', 'wm', 'size', 'reset']));
  }
}

/** `loom snapshot pull`; returns the lines to print. */
function pull(args, projectRoot, log) {
  const platform = args.platform;
  if (platform !== 'android' && platform !== 'ios') throw new Error('--platform android|ios is required');
  if (typeof args.out !== 'string') throw new Error('--out <dir> is required');
  const device = typeof args.device === 'string' ? args.device : undefined;
  const appId =
    typeof args['app-id'] === 'string' ? args['app-id'] : platform === 'android' ? androidAppId(projectRoot) : iosBundleId(projectRoot);
  if (!appId) throw new Error('could not find the app id: pass --app-id <id>');
  const sizes = args.sizes ? parseSizes(args.sizes) : null;
  if (sizes != null) {
    if (platform === 'android') {
      captureSizes({appId, device, sizes, waitSeconds: Number(args.wait) || 10});
    } else {
      log('--sizes: iOS has no window resize; capture on two simulators of different sizes, pull each, then `loom snapshot diff <dirA> <dirB>`');
    }
  }
  const source = platform === 'android' ? pullAndroid({appId, device}) : pullIos({appId, device});
  const out = path.resolve(args.out);
  const manifest = writeBundle(source, out);
  log(`pulled ${manifest.files.length} snapshot entr${manifest.files.length === 1 ? 'y' : 'ies'} into ${out}`);
  plainWarnings(manifest).forEach(line => log(line));
  if (sizes != null && platform === 'android') {
    formatDiff(diffDirectories(out)).forEach(line => log(line));
  }
  return manifest;
}

module.exports = {
  WINDOW_DERIVED,
  NEEDS_DEBUGGABLE,
  PLAIN_BUNDLED,
  sizeClass,
  plainWarnings,
  readSnapshots,
  buildManifest,
  writeBundle,
  diffSnapshots,
  diffDirectories,
  formatDiff,
  androidAppId,
  iosBundleId,
  parseSizes,
  pull,
};
