/**
 * the commit buffer writer (react-native/Libraries/Renderer/loom/LoomBuffer); null on stock React Native.
 * Loom's Metro integration resolves this file straight to the module (integration/metro.js `RUNTIME_FILES`), so it is
 * bundled only without the integration: then the require is optional (inside `try`), for stock React Native.
 */
'use strict';

try {
  module.exports = require('react-native/Libraries/Renderer/loom/LoomBuffer');
} catch {
  module.exports = null;
}
