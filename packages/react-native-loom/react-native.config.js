// react-native-loom has no native module of its own to autolink: its native code ships as overrides of React
// Native (and, for Reanimated, inside Reanimated's own build; see adapters/reanimated/README.md).
module.exports = {
  dependency: {
    platforms: {
      ios: null,
      android: null,
    },
  },
};
