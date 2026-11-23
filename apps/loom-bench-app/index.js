import './src/bench/differential';
import 'react-native-gesture-handler';
import {AppRegistry} from 'react-native';
import App from './App';
import {launchConfig} from './src/bench/probe';
import {name as appName} from './app.json';

// Bench-only: hold JS before React renders so the native replay frame stays on screen to be
// screenshotted (launch 2 with `--ei holdMs 6000`). Default 0: no change.
const holdMs = launchConfig.holdMs || 0;
if (holdMs > 0) {
  const until = Date.now() + holdMs;
  while (Date.now() < until) {}
}

AppRegistry.registerComponent(appName, () => App);
