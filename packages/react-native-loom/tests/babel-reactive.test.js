'use strict';

// The `reactive` feature of react-native-loom/babel: signal and store reads in JSX become bindings, reads left in a
// component's body subscribe it, and every rewrite is reported to devtools in development.

const test = require('node:test');
const assert = require('node:assert');
const babel = require('@babel/core');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function compile(source, {env = 'development', filename = '/app/src/Screen.js'} = {}) {
  return babel.transformSync(source, {
    filename,
    babelrc: false,
    configFile: false,
    envName: env,
    parserOpts: {plugins: ['jsx']},
    plugins: [[path.join(__dirname, '../babel'), {listBind: false, fold: false, signals: false}]],
  }).code;
}

const HEAD = "import {View, Text, FlatList} from 'react-native';\nimport {useLoomSignal, signal, createStore} from 'react-native-loom';\n";

test('a file that uses no Loom state is left exactly as written', () => {
  const source = "import {View, Text} from 'react-native';\nexport const A = ({o}) => <Text>{o.value}</Text>;\n";
  const out = compile(source);
  assert.doesNotMatch(out, /_loomR/);
  assert.match(out, /\{o\.value\}/);
});

test('a bare read of a signal the compiler can see becomes the signal itself', () => {
  const out = compile(HEAD + 'export function A() { const n = useLoomSignal(0); return <View style={{opacity: n.value}}><Text>{n.value}</Text></View>; }');
  assert.match(out, /opacity: n\b/);
  assert.match(out, /<Text>\{n\}<\/Text>/);
  assert.doesNotMatch(out, /_loomR\.track/); // nothing is left in the body: no render subscription
});

test('a bare `.value` of something it cannot see goes through read; an expression through derive', () => {
  const out = compile(HEAD + 'export function A({item}) { const n = useLoomSignal(1); return <Text>{item.value} {n.value * 2}</Text>; }');
  assert.match(out, /_loomR\.read\(item\)/);
  assert.match(out, /_loomR\.derive\(\(\) => n\.value \* 2, \{\s*name: "n\.value \* 2",\s*source: "src\/Screen\.js:3"\s*\}\)/);
});

test('production drops the devtools names and the report', () => {
  const out = compile(HEAD + 'export function A() { const n = useLoomSignal(1); return <Text>{n.value + 1}</Text>; }', {env: 'production'});
  assert.match(out, /_loomR\.derive\(\(\) => n\.value \+ 1\)/);
  assert.doesNotMatch(out, /_loomR\.report/);
});

test('style: the leaves of literal objects and arrays are bound, anything else is left to the render', () => {
  const out = compile(
    HEAD +
      'const fade = signal(1); const on = signal(false);\n' +
      'export function A({s}) { return <View style={[s.box, {opacity: fade.value, transform: [{scale: fade.value * 2}]}, on.value && s.active]} />; }',
  );
  assert.match(out, /opacity: fade\b/);
  assert.match(out, /scale: _loomR\.derive\(\(\) => fade\.value \* 2/);
  assert.match(out, /on\.value && s\.active/); // picks a style object: the component re-renders on it
  assert.match(out, /_loomR\.track\("A"/);
  assert.match(out, /kind: "render",[^}]*code: "on\.value && s\.active",[^}]*reason: "a style entry that is not a literal object"/);
});

test('a body read subscribes the component: one tracking hook and a finally around the body', () => {
  const out = compile(HEAD + 'const open = signal(false);\nexport const Panel = () => open.value ? <Text>a</Text> : null;');
  assert.match(out, /const _loomTrack = _loomR\.track\("Panel", "src\/Screen\.js:4"\);\s*try \{\s*return open\.value \?/);
  assert.match(out, /finally \{\s*_loomTrack\.end\(\);\s*\}/);
});

test('reads in handlers, effects and callbacks do not subscribe the component', () => {
  const out = compile(
    HEAD +
      "import {useEffect, useCallback} from 'react';\nconst n = signal(0);\n" +
      'export function A() { useEffect(() => { void n.value; }, []); const f = useCallback(() => n.value, []); return <Text onPress={() => { n.value = n.value + 1; }}>tap</Text>; }',
  );
  assert.doesNotMatch(out, /_loomR\.track/);
});

test('a hook that reads a signal is tracked too, and a memo or forwardRef component by its variable name', () => {
  const out = compile(
    HEAD +
      "import {memo} from 'react';\nconst n = signal(0);\n" +
      'export function useCount() { return n.value; }\nexport const Row = memo(function () { return <Text>{n.value > 1 ? "a" : "b"}</Text>; });\nexport const Big = memo(() => n.value > 3 ? <View /> : null);',
  );
  assert.match(out, /_loomR\.track\("useCount"/);
  assert.match(out, /_loomR\.track\("Big"/);
  assert.doesNotMatch(out, /_loomR\.track\("Row"/); // its only read is a binding now
});

test('JSX that builds elements from a read is left to the render', () => {
  const out = compile(HEAD + 'const todos = signal([]);\nexport function L() { return <View>{todos.value.map(t => <Text key={t}>{t}</Text>)}</View>; }');
  assert.match(out, /todos\.value\.map/);
  assert.match(out, /_loomR\.track\("L"/);
});

test('store reads are tracked without `.value`: in JSX bound, in the body subscribed', () => {
  const out = compile(
    HEAD + "export const app = createStore({user: {name: 'Ann'}, todos: []});\n" + 'export function P() { if (app.todos.length === 0) return null; return <Text>{app.user.name}</Text>; }',
  );
  assert.match(out, /_loomR\.derive\(\(\) => app\.user\.name/);
  assert.match(out, /_loomR\.track\("P"/);
});

test('a store part passed to a library component is a snapshot; an app component gets the store', () => {
  const out = compile(
    HEAD + "import {Row} from './Row';\nconst app = createStore({todos: []});\n" + 'export function L() { return <View><FlatList data={app.todos} /><Row items={app.todos} /></View>; }',
  );
  assert.match(out, /<FlatList data=\{_loomR\.snapshot\(app\.todos\)\}/);
  assert.match(out, /<Row items=\{app\.todos\}/);
});

test('a store or signal exported by a relative module is seen through the import', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-reactive-'));
  fs.writeFileSync(
    path.join(dir, 'store.ts'),
    "import {createStore, signal} from 'react-native-loom';\nexport const app = createStore({user: {name: 'a'}});\nexport const count = signal(0);\n",
  );
  const out = compile(
    "import {Text} from 'react-native';\nimport {app, count} from './store';\nexport function A() { return <Text>{app.user.name} {count.value}</Text>; }",
    {filename: path.join(dir, 'Screen.js')},
  );
  assert.match(out, /import \{ __loom as _loomR \} from "react-native-loom"/);
  assert.match(out, /_loomR\.derive\(\(\) => app\.user\.name/);
  assert.match(out, /\{count\}/);
});

test('development builds report every rewrite with its place and code', () => {
  const out = compile(HEAD + 'export function A() { const n = useLoomSignal(0); return <Text>{n.value} {n.value + 1}</Text>; }');
  assert.match(out, /_loomR\.report\("src\/Screen\.js", \[/);
  assert.match(out, /kind: "bind",\s*place: "src\/Screen\.js:3",\s*code: "n\.value"/);
  assert.match(out, /kind: "derive",\s*place: "src\/Screen\.js:3",\s*code: "n\.value \+ 1"/);
});

test('a write is never rewritten', () => {
  const out = compile(HEAD + 'const n = signal(0);\nexport function A() { return <Text onPress={() => n.value++}>{"x"}</Text>; }');
  assert.match(out, /n\.value\+\+/);
});

test('a LoomShell is bound like a View', () => {
  const out = compile(
    "import {LoomShell, signal} from 'react-native-loom';\nconst fade = signal(1);\nexport const S = () => <LoomShell style={{opacity: fade.value}} />;",
  );
  assert.match(out, /opacity: fade\b/);
});

test('the alias path is the same API: its file is compiled, and the helpers come from that path', () => {
  const out = compile(
    "import {Text} from 'react-native';\nimport {useLoomSignal} from 'react-native/Libraries/Loom';\nexport function A() { const n = useLoomSignal(0); return <Text>{n.value + 1}</Text>; }",
  );
  assert.match(out, /import \{ __loom as _loomR \} from "react-native\/Libraries\/Loom"/);
  assert.match(out, /_loomR\.derive\(\(\) => n\.value \+ 1/);
});

test('a component that reads a member of a prop or a context value is tracked: it may be a store passed in', () => {
  const out = compile(
    HEAD +
      "import {useContext} from 'react';\n" +
      'export function Field({form}) { return <FlatList data={[]} extraData={form.email} />; }\n' +
      'export function Themed() { const theme = useContext(Ctx); return theme.dark ? <View /> : null; }\n' +
      'export function Plain() { return <View />; }',
  );
  assert.match(out, /_loomR\.track\("Field"/);
  assert.match(out, /_loomR\.track\("Themed"/);
  assert.doesNotMatch(out, /_loomR\.track\("Plain"/);
});

test('Reanimated shared values are not Loom state: their .value reads and worklets are left alone', () => {
  const out = compile(
    HEAD +
      "import Animated, {useSharedValue, useAnimatedStyle, withTiming} from 'react-native-reanimated';\n" +
      'export function Fade() {\n' +
      '  const sv = useSharedValue(0);\n' +
      '  const style = useAnimatedStyle(() => ({opacity: sv.value}));\n' +
      "  function onEnd() { 'worklet'; sv.value = withTiming(1, {}, () => sv.value); }\n" +
      '  return <View><Animated.View style={style} /><Text>{sv.value}</Text></View>;\n' +
      '}',
  );
  assert.match(out, /<Text>\{sv\.value\}<\/Text>/); // not wrapped
  assert.doesNotMatch(out, /_loomR\.track/); // no render subscription
  assert.doesNotMatch(out, /_loomR\.read\(sv\)/);
});
