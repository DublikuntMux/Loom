module.exports = {
  presets: ['module:@react-native/babel-preset'],
  plugins: ['react-native-worklets/plugin', require.resolve('react-native-loom/babel-plugin-loom-signals')],
};
