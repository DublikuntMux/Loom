/**
 * the LoomList binding runtime (react-native/Libraries/Lists/LoomListBind); null on stock React Native.
 * Loom's Metro integration resolves this file straight to the module (integration/metro.js `RUNTIME_FILES`), so it is
 * bundled only without the integration: then the require is optional (inside `try`), for stock React Native.
 */
'use strict';

try {
  module.exports = require('react-native/Libraries/Lists/LoomListBind');
} catch {
  module.exports = null;
}
