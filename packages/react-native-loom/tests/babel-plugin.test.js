'use strict';

const test = require('node:test');
const assert = require('node:assert');
const babel = require('@babel/core');
const path = require('node:path');

function compile(source, options, env) {
  return babel.transformSync(source, {
    filename: '/app/src/Screen.js',
    babelrc: false,
    configFile: false,
    envName: env || 'development',
    plugins: [[path.join(__dirname, '../babel'), options || {}], ['@babel/plugin-transform-react-jsx', {runtime: 'automatic'}]],
  }).code;
}

const HEAD = "import {View, Text} from 'react-native';\n";

test('a View tree becomes one hoisted descriptor and one block call with only the dynamic values', () => {
  const out = compile(HEAD + 'export const A = ({n}) => <View style={{flex: 1}}><View opacity={n} /><Text>hi</Text></View>;');
  assert.match(out, /_loom\.define\(\["RCTView", \{\s*style: \{\s*flex: 1\s*\}\s*\}/); // the static style is baked in
  assert.match(out, /_loom\.block\(_loomD1, undefined, \[n\], \[/); // one dynamic value, the Text is a hole
  assert.match(out, /opacity: _loom\.s\(0\)/);
  assert.doesNotMatch(out, /<View/);
});

test('handlers and refs mark the node and its ancestors as needing a handle', () => {
  const out = compile(HEAD + 'export const A = ({f}) => <View><View onPress={f} /></View>;');
  assert.match(out, /\}, \[\["RCTView", \{[^]*?\}, \[\], true, 0, true\]\], true, 0, false\]/);
});

test('the key of the root View is the element key', () => {
  const out = compile(HEAD + 'export const A = ({id}) => <View key={id}><View /></View>;');
  assert.match(out, /_loom\.block\(_loomD1, id, /);
});

test('components, Text, fragments and expressions are holes in order', () => {
  const out = compile(HEAD + 'export const A = () => <View><View />{x}<Foo /><></></View>;');
  assert.match(out, /_loom\.h\(0\), _loom\.h\(1\), _loom\.h\(2\)/);
});

test('a single View, and Views from another module, are left alone', () => {
  assert.doesNotMatch(compile(HEAD + 'export const A = () => <View><Text /></View>;'), /_loom/);
  assert.doesNotMatch(compile("import {View} from './mine';\nexport const A = () => <View><View /></View>;"), /_loom/);
});

test('fallbacks leave the JSX and are reported with the reason and place in development', () => {
  const out = compile(HEAD + 'export const A = (p) => <View {...p}><View /></View>;\nexport const B = () => <View id="x"><View /></View>;\nexport const C = () => <View>text<View /></View>;');
  assert.doesNotMatch(out, /_loom\.block/);
  assert.match(out, /_loom\.fallback\("spread props", "src\/Screen\.js:2"\)/);
  assert.match(out, /_loom\.fallback\("the prop \\"id\\" is rewritten by View", "src\/Screen\.js:3"\)/);
  assert.match(out, /_loom\.fallback\("a string child of a View", "src\/Screen\.js:4"\)/);
});

test('no fallback report in production', () => {
  assert.doesNotMatch(compile(HEAD + 'export const A = (p) => <View {...p}><View /></View>;', {}, 'production'), /_loom/);
});

test('an inner View the plugin cannot decide is a hole; the rest still folds', () => {
  const out = compile(HEAD + 'export const A = (p) => <View><View /><View {...p} /></View>;');
  assert.match(out, /_loom\.block\(/);
  assert.match(out, /_loom\.h\(0\)/);
});

test('fold: false leaves everything alone', () => {
  assert.doesNotMatch(compile(HEAD + 'export const A = () => <View><View /></View>;', {fold: false}), /_loom/);
});

test('values and holes are evaluated in source order, through temporaries when a value follows a hole', () => {
  const out = compile(HEAD + 'export const A = () => <View a={f()}><View b={g()} />{h()}<View c={i()} />{j()}</View>;');
  const order = [...out.matchAll(/(_v\d*) = (\w)\(\)/g)].map(m => m[2]);
  assert.deepStrictEqual(order, ['f', 'g', 'h', 'i', 'j']);
  const plain = compile(HEAD + 'export const A = () => <View a={f()}><View b={g()} />{h()}</View>;');
  assert.doesNotMatch(plain, /_v\d* =/); // values first, then holes: already in order
});

test('__self and __source from the development JSX transform are not props', () => {
  const out = compile(HEAD + 'export const A = () => <View __self={this} __source={{}}><View /></View>;');
  assert.doesNotMatch(out, /__self/);
});
