// Jest for the JS renderer, signals and snapshot tests. The sources are CommonJS (Flow is stripped by
// the Metro transform in an app, not here), so no transform is needed and the React Native preset is
// not required. `react`, `react-test-renderer` and the reconciler resolve from the workspace install.
module.exports = {
  rootDir: __dirname,
  testMatch: ['<rootDir>/src/Libraries/Renderer/loom/__tests__/*-test.js'],
  testEnvironment: 'node',
  setupFiles: ['<rootDir>/tests/helpers/jest-setup.js'],
  globals: {__DEV__: true},
  transform: {},
};
