'use strict';

const fs = require('fs');
const path = require('path');

/** The react-reconciler release the JS renderer is built against. A branch for another React changes only this and package.json. */
const RECONCILER_VERSION = '0.34.0';

const PKG_ROOT = path.resolve(__dirname, '..');

/** The JS renderer's own copy of react-reconciler, never the app's hoisted one. */
function resolveReconcilerDir() {
  const declared = require('../package.json').dependencies['react-reconciler'];
  if (declared !== RECONCILER_VERSION) {
    throw new Error(`react-native-loom declares react-reconciler ${declared}, but lib/jsRenderer.js expects ${RECONCILER_VERSION}.`);
  }
  const dir = path.dirname(require.resolve('react-reconciler/package.json', {paths: [PKG_ROOT]}));
  const version = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version;
  if (version !== RECONCILER_VERSION) {
    throw new Error(`Loom's JS renderer needs react-reconciler ${RECONCILER_VERSION}, found ${version} at ${dir}.`);
  }
  return dir;
}

module.exports = {RECONCILER_VERSION, resolveReconcilerDir};
