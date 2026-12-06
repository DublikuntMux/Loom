---
outline: [2, 3]
---

# Babel and Metro

The build-time pieces: the Babel plugin, the Metro and Jest helpers, and the opt-in prop types. Setup
steps are in [Getting started](/guide/start/getting-started).

## Babel plugin

```js
// babel.config.js
module.exports = {
  presets: ['module:@react-native/babel-preset'],
  plugins: ['react-native-loom/babel'],
};
```

`react-native-loom/babel` is Loom's one Babel plugin. Each feature is an option, and all are on by default:
`['react-native-loom/babel', {fold: false}]` turns one off. Under another renderer the output still runs.

### `reactive`

Signal and store reads need no hook. A read in a `View` or `Text` prop or text becomes a binding, with no
render; a read in a component's body renders it again. See [The compiler](/guide/state/compiler).

<p class="api-meta"><code>boolean</code> · default <code>true</code></p>

### `listBind`

Records how each component's props reach its views, so LoomList binds recycled cells natively. Outside a LoomList the added props are `undefined`.

<p class="api-meta"><code>boolean</code> · default <code>true</code></p>

### `fold`

Host JSX trees become one hoisted descriptor and one block element per render. See [Folding](/guide/rendering/folding).

<p class="api-meta"><code>boolean</code> · default <code>true</code></p>

### `signals`

Development names and source locations for signals. No change in behavior.

<p class="api-meta"><code>boolean</code> · default <code>true</code></p>

## Metro

`require('react-native-loom/integration/metro')`

### `withLoom`

Maps `react-native` and `react-native/*` to the materialized tree, so Loom's JavaScript overrides are
what gets bundled, and materializes it first if needed. It also resolves the Loom JS renderer's files,
warns once in development when the Babel plugin is missing, and hosts the Loom panel in React Native
DevTools when `@rozenite/metro` is installed (`LOOM_DEVTOOLS=0` turns that off).

<p class="api-meta"><code>withLoom(config, projectRoot, options?): MetroConfig</code></p>

```js
module.exports = withLoom(mergeConfig(getDefaultConfig(__dirname), {}), __dirname);
```

`options.lazyImports` (default `true`) loads a module's imports on first use instead of with the module;
`{lazyImports: false}` turns it off.

### `loomJestModuleNameMapper`

The `moduleNameMapper` the React Native Jest preset would give, pointed at the materialized tree. Jest
replaces a preset's mapper with the project's own, so set it in `jest.config.js`.

<p class="api-meta"><code>loomJestModuleNameMapper(projectRoot): Record&lt;string, string&gt;</code></p>

### `loomJestConfig`

The two preset options a materialized tree needs, to spread next to the preset: `moduleNameMapper`, and `transformIgnorePatterns` so React Native's sources under `node_modules/.loom` are transformed.

<p class="api-meta"><code>loomJestConfig(projectRoot, config?)</code></p>

```js
module.exports = {preset: '@react-native/jest-preset', ...loomJestConfig(__dirname)};
```

## Prop types

The props and style keys Loom adds to React Native components are opt-in types, so React Native's own
types stay unchanged until you ask for them. Add them in `tsconfig.json`:

```json
{
  "compilerOptions": {
    "types": ["react-native-loom/props"]
  }
}
```

or with `/// <reference types="react-native-loom/props" />` in one file.

### `What they add`

- View styles and Image styles: `transition`, `when`, and the state keys such as `':pressed'`
  ([Motion](/reference/motion), [Layout and text](/reference/layout)).
- Text styles: `when`.
- `paint` on `View`, `Text`, `ScrollView` and `TextInput`, and `warp` on the same four ([Drawing with paint](/guide/motion/paint), [Warping views](/guide/motion/warp)).
- TextInput: `textCase` and `allowedCharacters` ([Layout and text](/reference/layout#text)).
