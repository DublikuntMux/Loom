/**
 * Jest transform for the `*-test.jsx` renderer tests: the test's own JSX goes through `react-native-loom/babel` (the
 * fold feature), so the blocks those tests mount are the ones the compiler makes. `jest.mock` calls are hoisted
 * above the imports, as babel-jest does.
 */
'use strict';

const babel = require('@babel/core');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// The compiler's own sources are part of the key: a changed compiler must not reuse a cached test transform.
const BABEL_DIR = path.join(__dirname, '..', '..', 'babel');
function compilerHash() {
  const hash = crypto.createHash('sha1');
  for (const name of fs.readdirSync(BABEL_DIR).sort()) {
    hash.update(name);
    hash.update(fs.readFileSync(path.join(BABEL_DIR, name)));
  }
  return hash.digest('hex');
}

module.exports = {
  getCacheKey(src, filename) {
    return crypto.createHash('sha1').update(src).update(filename).update(compilerHash()).update(fs.readFileSync(__filename)).digest('hex');
  },
  process(src, filename) {
    const result = babel.transformSync(src, {
      filename,
      babelrc: false,
      configFile: false,
      sourceType: 'module',
      plugins: [
        require.resolve('babel-plugin-jest-hoist'),
        [require.resolve('../../babel'), {fold: true, signals: false}],
        [require.resolve('@babel/plugin-transform-react-jsx'), {runtime: 'automatic'}],
        require.resolve('@babel/plugin-transform-modules-commonjs'),
      ],
    });
    return {code: result.code};
  },
};
