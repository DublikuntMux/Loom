module.exports = {
  ...(process.env.LOOM_BENCH_STOCK === '1' ? {} : {reactNativePath: './node_modules/.loom/react-native'}),
  dependencies: {
    // NativeWind 5's Metro transformer reads the `expo` package and Expo's Metro config; the app is not an Expo app,
    // so none of Expo's native code is linked.
    expo: {platforms: {android: null, ios: null}},
  },
};
