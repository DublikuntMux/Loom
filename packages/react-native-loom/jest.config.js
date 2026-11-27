// Jest for the JS renderer, signals and snapshot tests. The sources are CommonJS (Flow is stripped by
// the Metro transform in an app, not here), so they are not transformed and the React Native preset is
// not required. The `*-test.jsx` tests are written in JSX and compiled by `react-native-loom/babel`.
// `react`, `react-test-renderer` and the reconciler resolve from the workspace install.
module.exports = {
  rootDir: __dirname,
  testMatch: ['<rootDir>/src/Libraries/Renderer/loom/__tests__/*-test.js', '<rootDir>/src/Libraries/Renderer/loom/__tests__/*-test.jsx', '<rootDir>/src/Libraries/Lists/__tests__/*-test.js'],
  testEnvironment: 'node',
  setupFiles: ['<rootDir>/tests/helpers/jest-setup.js'],
  haste: {defaultPlatform: 'ios', platforms: ['android', 'ios']},
  globals: {__DEV__: true},
  // Only the React Native sources the event tests load for real are transformed (Flow and ES modules).
  // The compiled blocks of a `*-test.jsx` file load the block runtime of the test's current module registry.
  transform: {
    '/node_modules/react-native/(src|Libraries)/.*\\.js$': '<rootDir>/tests/helpers/rn-transform.js',
    '/src/Libraries/Lists/(__tests__/)?[^/]*\\.js$': '<rootDir>/tests/helpers/rn-transform.js',
    '/__tests__/.*-test\\.jsx$': '<rootDir>/tests/helpers/fold-transform.js',
  },
  moduleNameMapper: {'^react-native/Libraries/Renderer/loom/LoomBlockRuntime$': '<rootDir>/tests/helpers/blockRuntime.js'},
  transformIgnorePatterns: ['/node_modules/(?!react-native/(src|Libraries)/)'],
};
