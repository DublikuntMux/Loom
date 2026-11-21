module.exports = {
  root: true,
  extends: '@react-native',
  ignorePatterns: ['node_modules/', 'ios/', 'android/', 'server/assets/'],
  overrides: [{files: ['server/**/*.js', 'bench/**/*.js'], env: {node: true, es2022: true}, rules: {'no-bitwise': 'off'}}],
  rules: {
    // A benchmark app keeps small style objects next to the JSX they describe.
    'react-native/no-inline-styles': 'off',
    'react/no-unstable-nested-components': 'off',
    '@typescript-eslint/no-shadow': 'off',
  },
};
