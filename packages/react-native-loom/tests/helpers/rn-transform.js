/**
 * Jest transform for the React Native sources the event tests load for real (dispatchNativeEvent, the
 * public instances, the responder). They are Flow with ES modules; this strips the types and rewrites the
 * modules to CommonJS (and JSX to the automatic runtime), with the parser Metro's React Native preset uses. Nothing else in the package is
 * transformed.
 */
'use strict';

const babel = require('@babel/core');

module.exports = {
  process(src, filename) {
    const result = babel.transformSync(src, {
      filename,
      babelrc: false,
      configFile: false,
      sourceType: 'unambiguous',
      plugins: [
        require.resolve('babel-plugin-syntax-hermes-parser'),
        require.resolve('@babel/plugin-transform-flow-strip-types'),
        [require.resolve('@babel/plugin-transform-react-jsx'), {runtime: 'automatic'}],
        require.resolve('@babel/plugin-transform-modules-commonjs'),
      ],
    });
    return {code: result.code};
  },
};
