/**
 * Jest transform for the `*-test.jsx` renderer tests: the test's own JSX goes through `react-native-loom/babel` (the
 * fold feature), so the blocks those tests mount are the ones the compiler makes. `jest.mock` calls are hoisted
 * above the imports, as babel-jest does.
 */
'use strict';

const babel = require('@babel/core');

module.exports = {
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
