'use strict';

const fs = require('node:fs');
const path = require('node:path');
const transforms = require('./transforms');

function loadConfigPlugins() {
  try {
    return require('expo/config-plugins');
  } catch {
    return require('@expo/config-plugins');
  }
}

const {withSettingsGradle, withAppBuildGradle, withGradleProperties, withPodfile, withPodfileProperties, withDangerousMod, withAndroidManifest, withInfoPlist, AndroidConfig} =
  loadConfigPlugins();

const DEFAULTS = {renderer: true, js: 'background', jsRenderer: 'fabric', jsFold: false, snapshot: false, snapshotTrace: false, compileFromSource: false, releaseProfiling: false};

function resolveOptions(props) {
  const options = {...DEFAULTS, ...(props || {})};
  for (const key of ['renderer', 'jsFold', 'snapshot', 'snapshotTrace', 'compileFromSource', 'releaseProfiling']) {
    if (typeof options[key] !== 'boolean') {
      throw new Error(`react-native-loom: "${key}" must be true or false, got ${JSON.stringify(options[key])}`);
    }
  }
  if (options.js !== 'main' && options.js !== 'background') {
    throw new Error(`react-native-loom: "js" must be "main" or "background", got ${JSON.stringify(options.js)}`);
  }
  if (options.jsRenderer !== 'fabric' && options.jsRenderer !== 'loom') {
    throw new Error(`react-native-loom: "jsRenderer" must be "fabric" or "loom", got ${JSON.stringify(options.jsRenderer)}`);
  }
  return options;
}

// Same names as android/gradle.properties and ios/Podfile.properties.json.
function switches(options) {
  return {
    'loom.renderer': String(options.renderer),
    'loom.js': options.js,
    'loom.compileFromSource': String(options.compileFromSource),
    'loom.releaseProfiling': String(options.releaseProfiling),
  };
}

function apply(transform, contents, file) {
  const result = transform(contents);
  if (result.warning) {
    console.warn(`react-native-loom: ${file}: ${result.warning}. Left unchanged; see the getting-started guide.`);
  }
  return result.contents;
}

// Startup settings the runtime reads (LoomSettings): `<meta-data android:name="loom.<name>">` on Android,
// the `Loom` dictionary in Info.plist on iOS.
function runtimeSettings(options) {
  return {
    jsRenderer: options.jsRenderer === 'loom',
    jsFold: options.jsFold,
    snapshot: options.snapshot,
    snapshotTrace: options.snapshotTrace,
  };
}

function withLoomRuntimeSettings(config, options) {
  const values = runtimeSettings(options);
  config = withAndroidManifest(config, c => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(c.modResults);
    const names = Object.keys(values).map(name => `loom.${name}`);
    app['meta-data'] = (app['meta-data'] || []).filter(item => !names.includes(item.$['android:name']));
    for (const [name, value] of Object.entries(values)) {
      app['meta-data'].push({$: {'android:name': `loom.${name}`, 'android:value': value ? '1' : '0'}});
    }
    return c;
  });
  return withInfoPlist(config, c => {
    c.modResults.Loom = {...(c.modResults.Loom || {}), ...values};
    return c;
  });
}

function withLoomAndroid(config, options) {
  config = withSettingsGradle(config, c => {
    c.modResults.contents = apply(transforms.settingsGradle, c.modResults.contents, 'android/settings.gradle');
    return c;
  });
  config = withAppBuildGradle(config, c => {
    c.modResults.contents = apply(transforms.appBuildGradle, c.modResults.contents, 'android/app/build.gradle');
    return c;
  });
  return withLoomAndroidSwitches(config, options);
}

function withLoomAndroidSwitches(config, options) {
  return withGradleProperties(config, c => {
    const values = switches(options);
    c.modResults = c.modResults.filter(item => !(item.type === 'property' && item.key in values));
    for (const [key, value] of Object.entries(values)) {
      c.modResults.push({type: 'property', key, value});
    }
    return c;
  });
}

function withLoomIos(config, options) {
  config = withPodfile(config, c => {
    c.modResults.contents = apply(transforms.podfile, c.modResults.contents, 'ios/Podfile');
    return c;
  });
  return withLoomIosSwitches(config, options);
}

function withLoomIosSwitches(config, options) {
  return withPodfileProperties(config, c => {
    Object.assign(c.modResults, switches(options));
    return c;
  });
}

// metro.config.js lives in the project, not in a platform folder; patch it once per prebuild.
function withLoomMetro(config) {
  return withDangerousMod(config, [
    'ios',
    async c => {
      const file = path.join(c.modRequest.projectRoot, 'metro.config.js');
      if (!fs.existsSync(file)) {
        console.warn(
          'react-native-loom: no metro.config.js. Create one with `npx expo customize metro.config.js` and wrap it with withLoom from react-native-loom/integration/metro.',
        );
        return c;
      }
      const before = fs.readFileSync(file, 'utf8');
      const after = apply(transforms.metroConfig, before, 'metro.config.js');
      if (after !== before) {
        fs.writeFileSync(file, after);
      }
      return c;
    },
  ]);
}

// With JavaScript on the main thread, Expo's Android `installOnUIRuntime` deadlocks (see
// transforms.expoCoreModuleKt). Patch the one call in node_modules/expo-modules-core on prebuild.
function withLoomMainThreadFix(config) {
  return withDangerousMod(config, [
    'android',
    async c => {
      let pkg;
      try {
        pkg = require.resolve('expo-modules-core/package.json', {paths: [c.modRequest.projectRoot]});
      } catch {
        console.warn('react-native-loom: expo-modules-core not found; skipping the loom.js=main fix.');
        return c;
      }
      const file = path.join(
        path.dirname(pkg),
        'android/src/main/java/expo/modules/kotlin/defaultmodules/CoreModule.kt',
      );
      if (!fs.existsSync(file)) {
        console.warn('react-native-loom: expo-modules-core CoreModule.kt not found; skipping the loom.js=main fix.');
        return c;
      }
      const before = fs.readFileSync(file, 'utf8');
      const after = apply(transforms.expoCoreModuleKt, before, 'expo-modules-core CoreModule.kt');
      if (after !== before) {
        fs.writeFileSync(file, after);
      }
      return c;
    },
  ]);
}

/**
 * Options (all optional; same meaning as the `loom.*` switches in getting-started):
 *   renderer           boolean  Loom renderer on (default true); false builds stock React Native and
 *                               changes nothing else in the native projects
 *   js                 'main' | 'background'  where JavaScript runs (default 'background')
 *   jsRenderer         'fabric' | 'loom'  which JS renderer React runs on, read at app startup
 *                               (default 'fabric'; Android also `setprop debug.loom.js_renderer loom`)
 *   jsFold             boolean  fold single-host components in the Loom JS renderer (default false)
 *   snapshot           boolean  first-screen snapshots on (default false). Name the launch with
 *                               `LoomSnapshotEvents.setLaunchKey` (Android) or
 *                               `+[RCTSurfacePresenter loomSetSnapshotLaunchKey:]` (iOS) in app code
 *   snapshotTrace      boolean  snapshot diagnostics in the device log (default false)
 *   compileFromSource  boolean  build Loom from source instead of the prebuilt (default false)
 *   releaseProfiling   boolean  Release builds keep DevTools and tracing (default false)
 *
 *   ["react-native-loom", {"js": "main"}]
 */
function withLoom(config, props) {
  const options = resolveOptions(props);
  if (!options.renderer) {
    // Stock React Native (Fabric): leave the Gradle, Podfile and Metro setup alone. The materialized
    // tree carries Loom's headers, which stock React Native's native libraries must not compile against.
    return withLoomIosSwitches(withLoomAndroidSwitches(config, options), options);
  }
  config = withLoomAndroid(config, options);
  config = withLoomIos(config, options);
  config = withLoomRuntimeSettings(config, options);
  if (options.js === 'main') {
    config = withLoomMainThreadFix(config);
  }
  return withLoomMetro(config);
}

module.exports = withLoom;
module.exports.resolveOptions = resolveOptions;
module.exports.switches = switches;
module.exports.runtimeSettings = runtimeSettings;
module.exports.withLoomRuntimeSettings = withLoomRuntimeSettings;
