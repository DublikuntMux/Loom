// The fold microbench (`yarn bench:fold`): production React, the native commit mocked.
module.exports = {
  rootDir: __dirname,
  testMatch: ['<rootDir>/bench/*-bench.js'],
  testEnvironment: 'node',
  testTimeout: 600000,
  haste: {defaultPlatform: 'ios', platforms: ['android', 'ios']},
  globals: {__DEV__: false},
  transform: {},
};
