// `react-native-loom/internals` in the `stock` build (see metro.config.js): there is no renderer to instrument.
module.exports = {LoomSignals: require('./loomStub'), LoomBuffer: null};
