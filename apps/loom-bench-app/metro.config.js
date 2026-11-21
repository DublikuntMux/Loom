const {getDefaultConfig, mergeConfig} = require('@react-native/metro-config');
const {withLoom} = require('react-native-loom/integration/metro');

// LOOM_BENCH_STOCK=1 bundles stock react-native: the `stock` (Fabric) variant of bench/build.sh.
const merged = mergeConfig(getDefaultConfig(__dirname), {});
module.exports = process.env.LOOM_BENCH_STOCK === '1' ? merged : withLoom(merged, __dirname);
