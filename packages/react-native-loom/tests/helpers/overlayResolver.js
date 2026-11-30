/**
 * Jest resolver: a Loom override in src/ imports its neighbours by relative path, as the file does in React Native.
 * In an app they sit next to it in the materialized tree; here a neighbour Loom does not override is resolved from the
 * installed react-native, the same file the materialized tree copies.
 */
'use strict';

const path = require('path');

const SRC = path.join(__dirname, '..', '..', 'src') + path.sep;

module.exports = (request, options) => {
  try {
    return options.defaultResolver(request, options);
  } catch (error) {
    if (!options.basedir.startsWith(SRC) || !request.startsWith('.')) {
      throw error;
    }
    const upstreamRoot = path.dirname(require.resolve('react-native/package.json', {paths: [options.rootDir || __dirname]}));
    const upstreamBase = path.join(upstreamRoot, options.basedir.slice(SRC.length));
    return options.defaultResolver(request, {...options, basedir: upstreamBase});
  }
};
