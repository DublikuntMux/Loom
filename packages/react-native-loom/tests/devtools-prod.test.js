'use strict';

// Production builds must carry no devtools code: Metro replaces `__DEV__` with false and folds the dead
// branches before it collects dependencies, so a `require('./LoomDevtools')` behind `if (__DEV__)` (or
// `__DEV__ ? require(...) : null`) never reaches the bundle. This runs those same two Metro transforms
// over every renderer source and checks that no reference to the devtools modules is left.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');
const babel = require('@babel/core');
const {inlinePlugin, constantFoldingPlugin} = require('metro-transform-plugins');

const LOOM = path.join(__dirname, '..', 'src', 'Libraries', 'Renderer', 'loom');
const LOOM_INDEX = path.join(__dirname, '..', 'src', 'Libraries', 'Loom', 'index.js');
// The devtools modules themselves, and the overlay wrapper whose only job is to guard the require.
const DEVTOOLS_FILES = new Set(['LoomDevtools.js', 'LoomDevOverlayImpl.js']);

function transform(file, dev) {
  const source = fs.readFileSync(file, 'utf8');
  return babel.transformSync(source, {
    filename: file,
    babelrc: false,
    configFile: false,
    sourceType: 'script',
    parserOpts: {plugins: ['jsx', 'flow']},
    comments: false,
    plugins: [
      [inlinePlugin, {dev, inlinePlatform: false, isWrapped: false, platform: 'ios'}],
      [constantFoldingPlugin, {}],
    ],
  }).code;
}

const DEVTOOLS_REQUIRE = /require\(['"][^'"]*(LoomDevtools|LoomDevOverlayImpl)['"]\)/;

const files = fs
  .readdirSync(LOOM)
  .filter(name => name.endsWith('.js') && !DEVTOOLS_FILES.has(name))
  .map(name => path.join(LOOM, name))
  .concat([LOOM_INDEX]);

test('no renderer source references the devtools modules once __DEV__ is false', () => {
  const offenders = [];
  for (const file of files) {
    const code = transform(file, false);
    if (DEVTOOLS_REQUIRE.test(code)) {
      offenders.push(path.relative(LOOM, file));
    }
  }
  assert.deepEqual(offenders, []);
});

test('the same sources do reference them in development (the check can fail)', () => {
  const referencing = files.filter(file => DEVTOOLS_REQUIRE.test(transform(file, true)));
  assert.ok(referencing.length >= 5, 'only ' + referencing.length + ' files reference the devtools in development');
});
