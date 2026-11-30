const path = require('path');

// The example library (examples/loom-example-library) is linked by path, for the anim-loom-api screen:
// autolinking reads it from here and Metro resolves it (metro.config.js).
const exampleLibrary = {
  'react-native-loom-example-library': {
    root: path.resolve(__dirname, '../../examples/loom-example-library'),
  },
};

module.exports = {
  ...(process.env.LOOM_BENCH_STOCK === '1' ? {} : {reactNativePath: './node_modules/.loom/react-native'}),
  dependencies: exampleLibrary,
};
