'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const {tsconfig} = require('../lib/setup');

const TYPES = './node_modules/.loom/tsconfig.json';

test('setup makes tsconfig.json extend the generated types config', () => {
  const none = tsconfig('{\n  "compilerOptions": {}\n}\n');
  assert.equal(none.status, 'done');
  assert.deepEqual(JSON.parse(none.contents).extends, TYPES);

  const single = tsconfig('{"extends": "@react-native/typescript-config"}');
  assert.deepEqual(JSON.parse(single.contents).extends, ['@react-native/typescript-config', TYPES]);

  const list = tsconfig('{"extends": ["a", "b"]}');
  assert.deepEqual(JSON.parse(list.contents).extends, ['a', 'b', TYPES]);

  const empty = tsconfig('{"extends": []}');
  assert.deepEqual(JSON.parse(empty.contents).extends, [TYPES]);
});

test('setup handles comments in tsconfig.json and is idempotent', () => {
  const commented = tsconfig('// base\n{\n  "compilerOptions": {}\n}');
  assert.equal(commented.status, 'done');
  assert.match(commented.contents, /"extends": ".\/node_modules\/.loom\/tsconfig.json"/);
  assert.equal(tsconfig(commented.contents).status, 'already');
  assert.equal(tsconfig('[]').status, 'skipped');
});
