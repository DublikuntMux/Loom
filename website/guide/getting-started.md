# Getting started

This page takes you from an existing React Native 0.89 app to a running Loom app with a first
signal and a first snapshot, in about five minutes. Read it first; the rest of the guide goes
deeper on each step.

## Requirements

- Node.js 20 or newer, and an app on React Native 0.89 (Loom 0.89.x runs on React Native 0.89.x).
- npm, Yarn with `nodeLinker: node-modules`, or pnpm. Yarn Plug'n'Play is not supported.
- A native build. Loom does not run in Expo Go.

## 1. Install

```sh
npm install react-native-loom
```

Loom ships prebuilt, so the first build does not compile React Native.

**Expo.** Add the config plugin and run `npx expo prebuild`:

```json
{"expo": {"plugins": [["react-native-loom", {"jsRenderer": "loom"}]]}}
```

Loom 0.89 needs React Native 0.89, and the latest Expo SDK (58) pins React Native 0.88.1, so Expo
support is blocked on the SDK, not on Loom. Every option is on
[Expo plugin options](/reference/expo-plugin).

**Bare app.** Edit `settings.gradle`, `app/build.gradle`, the `Podfile` and `metro.config.js` as
described in [Installing in a bare app](/guide/installation).

Check it:

```sh
npx loom validate
```

## 2. Turn on the Loom JS renderer

The Expo option above does it. In a bare app set the `jsRenderer` startup setting
([how](/guide/js-renderer/setup)). Add the Babel plugin, which folds view trees and makes Loom state
reads work ([The compiler](/guide/signals/compiler)):

```js
// babel.config.js
module.exports = {
  presets: ['module:@react-native/babel-preset'],
  plugins: ['react-native-loom/babel'],
};
```

In the app, `Loom.jsRenderer` reads `'loom'`:

```js
import {Loom} from 'react-native-loom';
console.log(Loom.jsRenderer);
```

## 3. A first signal

```tsx
import {Pressable, Text, View} from 'react-native';
import {useLoomSignal} from 'react-native-loom';

export function Counter() {
  const count = useLoomSignal(0);
  return (
    <View>
      <Text>Count: {count.value}</Text>
      <Pressable onPress={() => count.value++}>
        <Text>+1</Text>
      </Pressable>
    </View>
  );
}
```

`Counter` renders once. Each press updates the one text view. More in
[Loom state](/guide/signals/).

## 4. A first snapshot

Turn on the `snapshot` setting (Expo: `"snapshot": true`), then save the first screen once it has
its content:

```js
import {LoomSnapshot} from 'react-native-loom';

<LoomSnapshot route="home">
  <HomeScreen />
</LoomSnapshot>
```

Launch the app twice from cold. The second launch shows the saved screen before your JavaScript
has loaded. More in [First-screen snapshots](/guide/snapshots/).

## Loom's additions are opt-in

Everything Loom adds on top of React Native is off until you use it. A `transition` or `when` style,
LoomList's `itemTransition` and TextInput's `textCase` act only where you write them; leave them
out and components behave as in stock React Native. Under stock React Native, or the Fabric JS
renderer, they are ignored.

- **Types:** add `"react-native-loom/props"` to `compilerOptions.types` in `tsconfig.json` to see
  the new props and style keys. Without it, React Native's types are unchanged.
- **Style checks:** set `Loom.propCheck = true` at the top of `index.js` (development builds) to
  have invalid style values reported with the JSX line that passed them.

## Next

- [What is Loom?](/guide/what-is-loom) and [Choosing a mode](/guide/modes)
- [Configuration](/reference/configuration) for every setting
- [Alpha limitations](/guide/limitations)
