/**
 * `react-native-loom/host`: Loom's native tree as plain calls, for building a renderer other than React on
 * Loom (see the "Building a renderer" architecture page). Unstable: it changes with the commit format
 * (`PROTOCOL_VERSION`). Null on stock React Native.
 */
'use strict';

module.exports = require('./runtime/host');
