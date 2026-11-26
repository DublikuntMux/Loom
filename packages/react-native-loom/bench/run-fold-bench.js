'use strict';

// `yarn bench:fold`: runs every (tree, mode) in its own process and prints the table. Lower is better; the
// ratio is against `plain`, so the compile-folded rows must be under 1.00x everywhere.
const {spawnSync} = require('node:child_process');
const path = require('node:path');

const trees = ['profile', 'deep', 'row', 'components'];
const modes = ['plain', 'runtime', 'compile'];
const jest = path.resolve(__dirname, '../../../node_modules/.bin/jest');
const results = {};
for (const tree of trees) {
  for (const mode of modes) {
    const out = spawnSync(jest, ['--config', 'jest.bench.config.js', '-i'], {
      cwd: path.resolve(__dirname, '..'),
      env: {...process.env, NODE_ENV: 'production', ONLY_MODE: mode, ONLY_TREE: tree, ROUNDS: process.env.ROUNDS || '300'},
      encoding: 'utf8',
    });
    const line = (out.stdout + out.stderr).split('\n').find(l => l.startsWith('RESULT '));
    if (line === undefined) {
      console.error(out.stdout + out.stderr);
      process.exit(1);
    }
    results[tree + '/' + mode] = JSON.parse(line.slice(7));
  }
}
for (const tree of trees) {
  const plain = results[tree + '/plain'];
  for (const mode of modes) {
    const r = results[tree + '/' + mode];
    const cell = key => (r[key].toFixed(3) + 'ms').padStart(9) + ' (' + (r[key] / plain[key]).toFixed(2) + 'x)';
    console.log(tree.padEnd(11), mode.padEnd(8), 'create', cell('creation'), ' mount', cell('mount'), ' update', cell('update'));
  }
}
