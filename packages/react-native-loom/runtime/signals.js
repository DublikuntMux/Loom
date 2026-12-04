/**
 * the signal core (react-native/Libraries/Renderer/loom/LoomSignals). It is pure JavaScript, so stock React Native gets
 * the package's own copy.
 * Loom's Metro integration resolves this file straight to the module (integration/metro.js `RUNTIME_FILES`), so it is
 * bundled only without the integration: then the require is optional (inside `try`).
 */
'use strict';

try {
  module.exports = require('react-native/Libraries/Renderer/loom/LoomSignals');
} catch {
  module.exports = require('../src/Libraries/Renderer/loom/LoomSignals');
}
