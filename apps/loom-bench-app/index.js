import './src/bench/differential';
import 'react-native-gesture-handler';
import {AppRegistry} from 'react-native';
import App from './App';
import {launchConfig} from './src/bench/probe';
import {name as appName} from './app.json';
import {LoomPerformance} from 'react-native-loom';

// The in-app performance reporter, opt-in: only on the feat-perf screen or with a `reporter` launch flag.
if (launchConfig.screen?.startsWith('feat-perf') || launchConfig.reporter) {
  LoomPerformance.enableReporter();
}

// Bench-only: hold JS before React renders so the native replay frame stays on screen to be
// screenshotted (launch 2 with `--ei holdMs 6000`). Default 0: no change.
const holdMs = launchConfig.holdMs || 0;
if (holdMs > 0) {
  const until = Date.now() + holdMs;
  while (Date.now() < until) {}
}

// `loombench://screen/micro` (or `micro-warm`): the renderer microbench replaces the whole app (src/micro/Micro.tsx).
AppRegistry.registerComponent(appName, () => {
  if (launchConfig.screen === 'micro' || launchConfig.screen?.startsWith('micro-warm') || launchConfig.screen?.startsWith('micro:')) {
    return require('./src/micro/Micro').Micro;
  }
  // `loombench://screen/glyphs`: text stress screen (src/micro/Glyphs.tsx).
  if (launchConfig.screen === 'glyphs') {
    return require('./src/micro/Glyphs').Glyphs;
  }
  // `loombench://screen/focus`: accessible/focusable order check (src/micro/FocusOrder.tsx).
  return launchConfig.screen === 'focus' ? require('./src/micro/FocusOrder').FocusOrder : App;
});
