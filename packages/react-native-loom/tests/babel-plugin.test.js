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
  assert.match(out, /_loom\.block\(_loomD1, undefined, \[n\], null\)/); // one dynamic value, no hole: the Text is folded
  assert.match(out, /\["RCTText", \{\}, \["hi"\], false, "LoomText", false, 1\]/); // its string is baked in
  assert.match(out, /opacity: _loom\.s\(0\)/);
  assert.doesNotMatch(out, /<View/);
});

test("define names the module's own View and Text, read at the first render", () => {
  const out = compile("import {View as V, Text} from 'react-native';\nexport const A = () => <V><V /><Text>hi</Text></V>;");
  assert.match(out, /, \(\) => \[V, Text\], "src\/Screen\.js:2"\)/);
  assert.match(compile(HEAD + 'export const A = () => <View><View /></View>;'), /, \(\) => \[View, undefined\], /);
  assert.match(compile(HEAD + 'export const A = () => <View><View /></View>;', {}, 'production'), /\]\], false, 0, false\], \(\) => \[View, undefined\]\)/);
});

test('a second name for View in one tree makes that node a hole', () => {
  const out = compile("import {View, View as V} from 'react-native';\nexport const A = () => <View><View /><V /></View>;");
  assert.match(out, /\[\["RCTView", \{\}, \[\], false, 0, false\], _loom\.h\(0\)\]/);
  assert.match(out, /_jsx\(V, \{\}\)\]\)/);
});

test('handlers and refs mark the node and its ancestors as needing a handle', () => {
  const out = compile(HEAD + 'export const A = ({f}) => <View><View onPress={f} /></View>;');
  assert.match(out, /\}, \[\["RCTView", \{[^]*?\}, \[\], true, 0, false\]\], true, 0, false\]/); // a handler is never a signal
});

test('the key of the root View is the element key', () => {
  const out = compile(HEAD + 'export const A = ({id}) => <View key={id}><View /></View>;');
  assert.match(out, /_loom\.block\(_loomD1, id, /);
});

test('components, fragments and expressions are holes in order', () => {
  const out = compile(HEAD + 'export const A = () => <View><View />{x}<Foo /><></></View>;');
  assert.match(out, /_loom\.h\(0\), _loom\.h\(1\), _loom\.h\(2\)/);
});

test('a single host element, and Views from another module, are left alone', () => {
  assert.doesNotMatch(compile(HEAD + 'export const A = () => <View><Foo /></View>;'), /_loom/);
  assert.doesNotMatch(compile(HEAD + 'export const A = () => <Text>hi</Text>;'), /_loom/);
  assert.match(compile(HEAD + 'export const A = () => <View><Text /></View>;'), /_loom\.block/); // a View with a Text folds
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

test('Text: static strings are baked in, a dynamic child is a text slot, a known signal is a signal slot', () => {
  const out = compile(
    HEAD + "import {useLoomSignal} from 'react-native-loom';\nexport function A({title}) { const n = useLoomSignal(0); return <View><Text numberOfLines={1}>Hi {title}: {n}</Text></View>; }",
  );
  assert.match(out, /\["RCTText", \{\s*numberOfLines: 1\s*\}, \["Hi ", _loom\.x\(0\), ": ", _loom\.ss\(1\)\], false, "LoomText", false, 1\]/);
  assert.match(out, /_loom\.block\(_loomD1, undefined, \[title, n\], null\)/);
});

test('Text: a nested Text is a node, an element or list child is a hole, a View inside a Text is a hole', () => {
  const out = compile(HEAD + 'export const A = ({items}) => <View><Text>a<Text style={s}>b</Text>{items.map(f)}{c}<View /></Text></View>;');
  assert.match(out, /\["RCTText", \{\}, \["a", \["RCTText", \{\s*style: _loom\.s\(0\)\s*\}, \["b"\], false, "LoomText", true, 1\], _loom\.h\(0\), _loom\.x\(1\), _loom\.h\(1\)\]/);
});

test('Text: a prop Text handles itself keeps it a real Text (a hole)', () => {
  const out = compile(HEAD + 'export const A = ({f}) => <View><View /><Text onPress={f}>x</Text></View>;');
  assert.match(out, /_loom\.h\(0\)/);
  assert.doesNotMatch(out, /RCTText/);
  const selectable = compile(HEAD + "export const A = () => <View><Text style={{userSelect: 'text'}}>x</Text></View>;");
  assert.doesNotMatch(selectable, /RCTText/);
});

test('Text at the root folds with a nested Text', () => {
  const out = compile(HEAD + 'export const A = ({n}) => <Text>a<Text>{n}</Text></Text>;');
  assert.match(out, /_loom\.block\(_loomD1, undefined, \[n\], null\)/);
});

test('a prop that can be a signal makes the node bound; a handler, a ref and a literal do not', () => {
  const out = compile(HEAD + 'export const A = ({o, f}) => <View><View onPress={f} /><View opacity={o} /></View>;');
  assert.match(out, /onPress: _loom\.s\(0\)\s*\}, \[\], true, 0, false\]/);
  assert.match(out, /opacity: _loom\.s\(1\)\s*\}, \[\], false, 0, true\]/);
});

test('signals: development names and source are injected into useLoomSignal and useLoomComputed', () => {
  const src = "import {useLoomSignal, useLoomComputed} from 'react-native-loom';\nexport function A() { const count = useLoomSignal(0); const twice = useLoomComputed(() => count.value * 2, {native: true}); const own = useLoomSignal(1, {name: 'mine'}); useLoomSignal(2); }";
  const out = compile(src);
  assert.match(out, /useLoomSignal\(0, \{\s*name: "count",\s*source: "src\/Screen\.js:2"\s*\}\)/);
  assert.match(out, /\{\s*name: "twice",\s*source: "src\/Screen\.js:2",\s*native: true\s*\}/);
  assert.match(out, /useLoomSignal\(1, \{\s*name: 'mine'\s*\}\)/); // the author's own name stays
  assert.match(out, /useLoomSignal\(2\)/); // not a named variable
  assert.doesNotMatch(compile(src, {}, 'production'), /source:/);
  assert.doesNotMatch(compile(src, {signals: false}), /source:/);
});

// LoomList's pure-row mark (plan 7.2 item 1): `Component.loomRow = true` for a hook-free component whose every return is
// one folded block (its holes are decided at projection time). The mark is necessary, not sufficient: whether an item is native is decided per projection.
test('markPureRows: a hook-free component returning one hole-less block is marked', () => {
  const out = compile(HEAD + 'export function Row({item}) { return <View><Text>{item.title}</Text></View>; }');
  assert.match(out, /Row\.loomRow = true/);
  assert.match(out, /_loom\.block\(_loomD1, undefined, \[item\.title\], null\)/);
});

test('markPureRows: a conditional between hole-less blocks is marked', () => {
  const out = compile(
    HEAD +
      'export function Row({a}) { return a ? <View><Text>a</Text></View> : <View><Text>b</Text></View>; }',
  );
  assert.match(out, /Row\.loomRow = true/);
});

test('markPureRows: an arrow component assigned to const is marked', () => {
  const out = compile(HEAD + 'export const Row = ({item}) => <View><Text>{item.title}</Text></View>;');
  assert.match(out, /Row\.loomRow = true/);
});

test('markPureRows: a hook, a second return shape, a spread or a lowercase name is not marked; a hole is (decided at projection)', () => {
  const hook = compile(HEAD + 'export function Row({item}) { const v = useState(0); return <View><Text>{item.title}</Text></View>; }');
  assert.doesNotMatch(hook, /Row\.loomRow/);

  const hole = compile(HEAD + 'export function Row({item, children}) { return <View><Text>{item.title}</Text>{children}</View>; }');
  assert.match(hole, /Row\.loomRow = true/);
  assert.match(hole, /_loom\.block\(_loomD1, undefined, \[item\.title\], \[children\]\)/);

  const twoShapes = compile(
    HEAD +
      'export function Row({a}) { if (a) { return <View><Text>a</Text></View>; } return null; }',
  );
  assert.doesNotMatch(twoShapes, /Row\.loomRow/);

  const spread = compile(HEAD + 'export function Row({item}) { return <View><Text {...item}>{item.title}</Text></View>; }');
  assert.doesNotMatch(spread, /Row\.loomRow/);

  const lowercase = compile(HEAD + 'export function row({item}) { return <View><Text>{item.title}</Text></View>; }');
  assert.doesNotMatch(lowercase, /row\.loomRow/);
});

test('markPureRows: a component nested in another component is not marked', () => {
  const out = compile(
    HEAD +
      'export function Screen() { function Row({item}) { return <View><Text>{item.title}</Text></View>; } return <View />; }',
  );
  assert.doesNotMatch(out, /Row\.loomRow/);
});
