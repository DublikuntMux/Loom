module.exports = {
  presets: ['module:@react-native/babel-preset'],
  plugins: [
    ['react-native-loom/babel', {fold: true, signals: true}],
    // Unistyles links styled components to their native nodes; only files under `screens/`.
    ['react-native-unistyles/plugin', {root: 'screens'}],
    'react-native-worklets/plugin',
  ],
};
