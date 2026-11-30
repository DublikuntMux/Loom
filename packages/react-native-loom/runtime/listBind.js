/**
 * The LoomList binding runtime the compiler's output requires (babel/listBind.js). Loom's Metro integration resolves
 * this name straight to the materialized React Native tree's Libraries/Lists/LoomListBind.js; this file is the same
 * module for anything that resolves it without that integration. A Loom name, so app code never carries a deep
 * `react-native/...` import (React Native warns about those in development).
 */
'use strict';

module.exports = require('react-native/Libraries/Lists/LoomListBind');
