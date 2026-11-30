'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {test} = require('node:test');
const cli = require('../lib/snapshot');

function snapshot({route = 'home', scheme = 'light', width = 390, height = 844, variant = '', title = 'Hello', pad = 16, rowHeight = 50}) {
  return {
    version: 6,
    routeKey: route,
    appKey: 'App',
    appVersion: '1.0',
    buildNumber: '7',
    scheme,
    variant,
    locale: 'en-US',
    width,
    height,
    fontScale: 1,
    osVersion: '18.6',
    rootChildren: [2],
    nodes: [
      {tag: 2, jsType: 'RCTView', props: {paddingHorizontal: pad, width}, text: '', children: [4, 6]},
      {tag: 4, jsType: 'RCTText', props: {fontSize: 14}, text: '', children: [8]},
      {tag: 8, jsType: 'RCTRawText', props: {}, text: title, children: []},
      {tag: 6, jsType: 'RCTView', props: {height: rowHeight}, text: '', children: []},
    ],
  };
}

function fixture(files, index) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-snapshot-cli-'));
  for (const [name, value] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));
  }
  if (index) fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify(index));
  return dir;
}

test('the manifest lists every snapshot file with its route, launch key, environment and size class', () => {
  const dir = fixture(
    {
      'a.json': snapshot({}),
      'b.json': snapshot({scheme: 'dark', variant: 'pro', width: 800, height: 1280}),
      'c.json': snapshot({route: 'cart'}),
      'broken.json': '{not json',
      'notes.json': {unrelated: true},
    },
    {version: 2, launchKeys: {default: 'home', 'app://cart': 'cart', 'app://home': 'home'}, routes: {}},
  );
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-snapshot-out-'));
  try {
    const manifest = cli.writeBundle(dir, out);
    assert.equal(manifest.version, 1);
    // a.json and b.json belong to "home", which two launch keys reach: two entries each; c.json one.
    assert.equal(manifest.files.length, 5);
    const light = manifest.files.find(f => f.file === 'a.json' && f.launchKey === 'default');
    assert.deepEqual(
      {...light, bytes: undefined},
      {
        file: 'a.json', route: 'home', launchKey: 'default', scheme: 'light', locale: 'en-US', fontScale: 1, osVersion: '18.6',
        width: 390, height: 844, sizeClass: 'compact', variant: '', shell: false, appVersion: '1.0', buildNumber: '7', bytes: undefined,
      },
    );
    assert.ok(light.bytes > 0);
    const dark = manifest.files.find(f => f.file === 'b.json');
    assert.equal(dark.variant, 'pro');
    assert.equal(dark.sizeClass, 'medium');
    assert.deepEqual(fs.readdirSync(out).sort(), ['a.json', 'b.json', 'c.json', 'manifest.json']); // no index.json, no junk
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8')), manifest);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
    fs.rmSync(out, {recursive: true, force: true});
  }
});

test('every plain bundled snapshot gets one warning; a snapshot with a LoomShell region gets none', () => {
  const shelled = snapshot({route: 'feed', variant: 'signed-in'});
  shelled.nodes[0].shellId = 'feed';
  const dir = fixture(
    {'welcome.json': snapshot({route: 'welcome'}), 'feed.json': shelled},
    {version: 2, launchKeys: {default: 'welcome', 'app://welcome': 'welcome', 'app://feed': 'feed'}, routes: {}},
  );
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-snapshot-out-'));
  try {
    const manifest = cli.writeBundle(dir, out);
    assert.equal(manifest.files.find(f => f.file === 'feed.json').shell, true);
    assert.deepEqual(cli.plainWarnings(manifest), [`welcome (welcome.json): ${cli.PLAIN_BUNDLED}`]);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
    fs.rmSync(out, {recursive: true, force: true});
  }
});

test('size classes follow the Android window size classes', () => {
  assert.equal(cli.sizeClass(360), 'compact');
  assert.equal(cli.sizeClass(600), 'medium');
  assert.equal(cli.sizeClass(840), 'expanded');
});

test('diff names the props that depend on the window, by node path', () => {
  const dir = fixture({
    'phone.json': snapshot({width: 390, height: 844, pad: 16}),
    'tall.json': snapshot({width: 412, height: 915, pad: 16, rowHeight: 62}),
    'dark.json': snapshot({scheme: 'dark', width: 412, height: 915}),
  });
  try {
    const results = cli.diffDirectories(dir);
    assert.equal(results.length, 1); // dark is another scheme: never paired
    assert.deepEqual(results[0].sizes.slice().sort(), ['390x844', '412x915']);
    const props = results[0].differences.map(d => `${d.path}:${d.prop}`).sort();
    assert.deepEqual(props, ['0/1:height', '0:width']);
    const lines = cli.formatDiff(results);
    assert.match(lines[0], /2 prop\(s\) differ, window-derived: prefer LoomShell regions for bundled snapshots/);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('captures that only differ in size-independent ways report nothing; one size has nothing to compare', () => {
  const a = fixture({'a.json': snapshot({width: 390})});
  const b = fixture({'b.json': snapshot({width: 412, height: 915})});
  try {
    assert.deepEqual(cli.diffSnapshots({...snapshot({}), nodes: snapshot({}).nodes}, snapshot({})), []);
    assert.deepEqual(cli.formatDiff(cli.diffDirectories(a)), ['no two captures of the same screen at different sizes to compare']);
    const across = cli.diffDirectories(a, b); // two dirs: pulled from two devices
    assert.equal(across.length, 1);
    assert.match(cli.formatDiff(across)[0], /home \(390x844 vs 412x915\)/);
  } finally {
    fs.rmSync(a, {recursive: true, force: true});
    fs.rmSync(b, {recursive: true, force: true});
  }
});

test('--sizes parses WxH pairs and rejects anything else', () => {
  assert.deepEqual(cli.parseSizes('1080x2340,1080x2000'), [{width: 1080, height: 2340}, {width: 1080, height: 2000}]);
  assert.throws(() => cli.parseSizes('1080'), /WxH/);
});

test('the app id comes from the Gradle file or the Xcode project', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-snapshot-app-'));
  try {
    fs.mkdirSync(path.join(root, 'android/app'), {recursive: true});
    fs.writeFileSync(path.join(root, 'android/app/build.gradle'), 'android {\n  defaultConfig {\n    applicationId "com.example.shop"\n  }\n}\n');
    assert.equal(cli.androidAppId(root), 'com.example.shop');
    fs.mkdirSync(path.join(root, 'ios/Shop.xcodeproj'), {recursive: true});
    fs.writeFileSync(
      path.join(root, 'ios/Shop.xcodeproj/project.pbxproj'),
      'PRODUCT_BUNDLE_IDENTIFIER = "$(inherited)";\nPRODUCT_BUNDLE_IDENTIFIER = "com.example.shop.ios";\n',
    );
    assert.equal(cli.iosBundleId(root), 'com.example.shop.ios');
    assert.equal(cli.androidAppId(os.tmpdir()), null);
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
});

test('pull needs a platform and an output directory', () => {
  assert.throws(() => cli.pull({out: 'x'}, process.cwd(), () => {}), /--platform/);
  assert.throws(() => cli.pull({platform: 'android'}, process.cwd(), () => {}), /--out/);
});
