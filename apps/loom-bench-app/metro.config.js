const path = require('path');
const {getDefaultConfig, mergeConfig} = require('@react-native/metro-config');
const {getBundleModeMetroConfig} = require('react-native-worklets/bundleMode');
const {withLoom} = require('react-native-loom/integration/metro');

// LOOM_BENCH_STOCK=1 bundles stock react-native: the `stock` (Fabric) variant of bench/build.sh. Stock has
// no `react-native/Libraries/Loom` and no renderer sources, so the bench's few imports of them resolve to a stub there.
const stock = process.env.LOOM_BENCH_STOCK === '1';
const merged = mergeConfig(getDefaultConfig(__dirname), stock
  ? {
      resolver: {
        resolveRequest: (context, moduleName, platform) =>
          moduleName === 'react-native/Libraries/Loom' || moduleName.startsWith('react-native/Libraries/Renderer/loom/')
            ? {type: 'sourceFile', filePath: path.join(__dirname, 'src/bench/loomStub.js')}
            : context.resolveRequest(context, moduleName, platform),
      },
    }
  : {});
// Worklets Bundle Mode: worklet code ships as Hermes bytecode in the bundle instead of source text the UI runtime
// compiles on first use.
const withWorklets = getBundleModeMetroConfig(merged);
module.exports = stock ? withWorklets : withLoom(withWorklets, __dirname);
