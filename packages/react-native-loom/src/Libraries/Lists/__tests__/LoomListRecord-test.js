/**
 * The record writer against the real commit buffer: a native row's press slots (plan 7.2 item 3). A View does not
 * declare `onPress` / `onLongPress` (React Native ignores them), yet a native row has no responder, so the record must
 * tell native that the node is pressable. The encoder writes a boolean-true entry under the prop's own key — never the
 * handler function.
 *
 * @format
 */

'use strict';

global.__DEV__ = false;
global.RN$Bridgeless = true;
global.__fbBatchedBridgeConfig = {remoteModuleConfig: [], localModulesConfig: []};

const commits = [];

jest.mock('react-native/Libraries/Renderer/shims/ReactFabric', () => ({
  __esModule: true,
  default: new Proxy({}, {get: (_, key) => (...args) => require('../../Renderer/loom/LoomRenderer')[key](...args)}),
}));
jest.mock('react-native/Libraries/Utilities/NativePlatformConstantsIOS', () => ({
  __esModule: true,
  default: {getConstants: () => ({isTesting: true, reactNativeVersion: {major: 0, minor: 89, patch: 0}, osVersion: '1', interfaceIdiom: 'phone', forceTouchAvailable: false, systemName: 'iOS'})},
}));
jest.mock('react-native/Libraries/Components/TextInput/TextInputState', () => ({__esModule: true, default: {}}));
jest.mock('../../Renderer/loom/LoomRNContract', () => require('../../../../tests/helpers/rnContract'));
jest.mock('../../Components/View/View', () => {
  const jsx = require('react/jsx-runtime').jsx;
  function View(props) {
    return jsx('RCTView', props);
  }
  return {__esModule: true, default: View, loomHostViewProps: props => props};
}, {virtual: true});
jest.mock('../../Components/View/ViewNativeComponent', () => ({__esModule: true, default: 'RCTView'}), {virtual: true});
jest.mock('../../Text/TextNativeComponent', () => ({NativeText: 'RCTText', NativeVirtualText: 'RCTVirtualText'}), {virtual: true});
jest.mock('../../Text/Text', () => {
  const jsx = require('react/jsx-runtime').jsx;
  function Text(props) {
    return jsx('LoomText', props);
  }
  return {
    __esModule: true,
    default: Text,
    loomHostTextProps: props => props,
    loomBlockTextProps: props => ({...props}),
    loomBlockTextStyle: style => style,
  };
}, {virtual: true});

const babel = require('@babel/core');
const path = require('node:path');
const React = require('react');

const SOURCE = `
import React from 'react';
import {View, Text} from 'react-native';
export function Row({item}) {
  return (
    <View style={{height: item.h}} onPress={item.onPress} onLongPress={item.onLongPress}>
      <Text>{item.title}</Text>
    </View>
  );
}
`;

function compile(source) {
  return babel.transformSync(source, {
    filename: '/t/Rows.js',
    babelrc: false,
    configFile: false,
    plugins: [
      [path.join(__dirname, '../../../../babel'), {signals: false}],
      ['@babel/plugin-transform-react-jsx', {runtime: 'automatic'}],
      '@babel/plugin-transform-modules-commonjs',
    ],
  }).code;
}

let Buffer;
let Runtime;

beforeEach(() => {
  jest.resetModules();
  jest.useFakeTimers();
  global.nativeFabricUIManager = {
    loomSettings: {jsRenderer: 'loom', jsFold: true},
    loomCommit: (rootTag, defs, defsLength, ops, opsLength, side) => {
      commits.push({
        defs: Array.from(new Float64Array(defs).subarray(0, defsLength)),
        ops: Array.from(new Float64Array(ops).subarray(0, opsLength)),
        side: side.slice(),
      });
    },
  };
  const Registry = require('react-native/Libraries/Renderer/shims/ReactNativeViewConfigRegistry');
  for (const name of ['RCTView', 'RCTText', 'RCTVirtualText', 'LoomBadge']) {
    try {
      Registry.get(name);
    } catch {
      Registry.register(name, () => ({uiViewClassName: name, validAttributes: {}}));
    }
  }
  Buffer = require('../../Renderer/loom/LoomBuffer');
  Runtime = require('../../Renderer/loom/LoomBlockRuntime');
});

// What `./parts` exports to the compiled sources: components the plugin cannot type, read by the runtime.
let parts = {};

function evaluate(code) {
  const module = {exports: {}};
  const needs = name => {
    if (name === 'react-native') {
      return {
        View: require('../../Components/View/View').default,
        Text: require('../../Text/Text').default,
        requireNativeComponent: native => native, // what React Native returns: the view config's name
      };
    }
    if (name === './parts') {
      return parts;
    }
    if (name === 'react' || name === 'react/jsx-runtime') {
      return require(name);
    }
    return require('../../Renderer/loom/LoomBlockRuntime');
  };
  new Function('module', 'exports', 'require', code)(module, module.exports, needs);
  return module.exports;
}

/** The id `defineKey` gave `name` in the buffer's definitions. */
function keyId(commit, name) {
  const {defs, side} = commit;
  const at = side.indexOf(name);
  if (at < 0) {
    return -1;
  }
  // A key definition is [OP_DEFINE_KEY (=1), id, side index]. Template nodes can contain the same words, so the last
  // match wins: key definitions for record entries are appended after the template definition.
  let id = -1;
  for (let i = 0; i + 2 < defs.length; i++) {
    if (defs[i] === 1 && defs[i + 2] === at) {
      id = defs[i + 1];
    }
  }
  return id;
}

describe('a native row record', () => {
  it('marks View onPress/onLongPress as press slots and never stores the handler functions', () => {
    const rows = evaluate(compile(SOURCE));
    Runtime.setProjecting(true);
    let projected;
    try {
      projected = rows.Row({
        item: {h: 40, title: 'hi', onPress: () => {}, onLongPress: () => {}},
      });
    } finally {
      Runtime.setProjecting(false);
    }
    expect(projected).not.toBe(Runtime.NOT_NATIVE);

    const {writeRecord} = require('../../Renderer/loom/LoomBlock');
    expect(writeRecord(7, projected.desc, projected.values)).toBe(true);
    Buffer.commit(1);
    const commit = commits[0];

    const onPress = keyId(commit, 'onPress');
    const onLongPress = keyId(commit, 'onLongPress');
    expect(onPress).toBeGreaterThan(0);
    expect(onLongPress).toBeGreaterThan(0);

    // writeRecord writes one record: [key, templateId, then the node entries]. The controller puts it behind a
    // ListRecords head; K_TRUE is 1, so the press entry is [key id * 8 + 1, 0].
    expect(commit.ops.slice(0, 2)).toEqual([7, projected.desc.templateId]);
    expect(commit.ops).toContain(onPress * 8 + 1);
    expect(commit.ops).toContain(onLongPress * 8 + 1);

    // The handlers cannot cross to native: nothing in the side table is a function.
    expect(commit.side.every(value => typeof value !== 'function')).toBe(true);
  });

  const HOLES = `
import React from 'react';
import {View, Text} from 'react-native';
function Action({label, fill}) {
  return (
    <View style={{flexDirection: 'row'}}>
      <View style={{backgroundColor: fill}} />
      <Text>{label}</Text>
    </View>
  );
}
function Stateful({label}) {
  const [on] = React.useState(false);
  return (
    <View>
      <Text>{label}</Text>
    </View>
  );
}
export function Post({item}) {
  return (
    <View style={{padding: 4}}>
      <Text>{item.title}</Text>
      <View>
        <Action label={item.a} fill="#111" />
        {item.b ? <Action label={item.b} fill="#222" /> : null}
      </View>
    </View>
  );
}
export function Mixed({item}) {
  return (
    <View>
      <Text>{item.title}</Text>
      <Stateful label={item.a} />
    </View>
  );
}
`;

  function project(row, item) {
    Runtime.setProjecting(true);
    try {
      return row({item});
    } finally {
      Runtime.setProjecting(false);
    }
  }

  it('joins a pure child component into the row template and appends its values', () => {
    const rows = evaluate(compile(HOLES));
    const first = project(rows.Post, {title: 'T', a: 'one', b: 'two'});
    expect(first).not.toBe(Runtime.NOT_NATIVE);
    // The parent's values come first (title), then each child's (style, fill, label).
    expect(first.values).toContain('T');
    expect(first.values).toContain('one');
    expect(first.values).toContain('two');
    expect(first.desc.holeNodes === null || first.desc.holeNodes.length === 0).toBe(true);

    const {writeRecord} = require('../../Renderer/loom/LoomBlock');
    expect(writeRecord(1, first.desc, first.values)).toBe(true);

    // The same shape again reuses the joined descriptor; a row whose conditional hole is empty is a different shape.
    const again = project(rows.Post, {title: 'U', a: 'x', b: 'y'});
    expect(again.desc).toBe(first.desc);
    const fewer = project(rows.Post, {title: 'V', a: 'z', b: null});
    expect(fewer).not.toBe(Runtime.NOT_NATIVE);
    expect(fewer.desc).not.toBe(first.desc);
    expect(writeRecord(2, fewer.desc, fewer.values)).toBe(true);
  });

  it('stays a React row when a hole is a component that is not a pure row', () => {
    const rows = evaluate(compile(HOLES));
    expect(rows.Post.loomRow).toBe(true);
    expect(rows.Mixed.loomRow).toBe(true); // marked: the hole is decided at projection
    const mixed = project(rows.Mixed, {title: 'T', a: 'one'});
    expect(mixed).toBe(Runtime.NOT_NATIVE);
  });

  const GENERIC = `
import React, {memo, forwardRef} from 'react';
import {View, Text, requireNativeComponent} from 'react-native';
import {Native, Composite, Pure, Hooked} from './parts';
const Badge = requireNativeComponent('LoomBadge');
const Label = memo(function Label({text}) {
  return (
    <View>
      <Text>{text}</Text>
    </View>
  );
});
const Forwarded = forwardRef(function Forwarded({text}, ref) {
  return (
    <View>
      <Text>{text}</Text>
    </View>
  );
});
export function Post({item}) {
  return (
    <View>
      <Badge count={item.n}>
        <View />
      </Badge>
      <Native value={item.v} />
      <Label text={item.title} />
      <Forwarded text={item.title} />
    </View>
  );
}
export function WithComposite({item}) {
  return (
    <View>
      <Text>{item.title}</Text>
      <Composite value={item.v} />
    </View>
  );
}
export function WithPure({item}) {
  return (
    <View>
      <Text>{item.title}</Text>
      <Pure value={item.v} />
    </View>
  );
}
export function WithHooks({item}) {
  return (
    <View>
      <Text>{item.title}</Text>
      <Hooked value={item.v} />
    </View>
  );
}
export function WithBranches({item}) {
  return (
    <View>
      <Text>{item.title}</Text>
      {item.k ? <Text>{item.t}</Text> : null}
      {item.q ? <View><Text>{item.t}</Text></View> : null}
    </View>
  );
}
export function WithHandler({item}) {
  return (
    <View onLayout={item.onLayout}>
      <Text>{item.title}</Text>
    </View>
  );
}
`;

  function Composite({value}) {
    return React.createElement('RCTView', {value});
  }
  function Hooked({value}) {
    React.useState(0);
    return null;
  }

  beforeEach(() => {
    const pure = evaluate(compile("import {View, Text} from 'react-native';\nexport function Pure({value}) { return <View><Text>{value}</Text></View>; }"));
    parts = {Native: 'LoomBadge', Composite, Pure: pure.Pure, Hooked};
  });

  it('folds native components, a native component read at runtime and memo / forwardRef rows into one template', () => {
    const rows = evaluate(compile(GENERIC));
    expect(rows.Post.loomRow).toBe(true);
    const first = project(rows.Post, {n: 3, v: 'x', title: 'T'});
    expect(first).not.toBe(Runtime.NOT_NATIVE);
    const {writeRecord} = require('../../Renderer/loom/LoomBlock');
    expect(writeRecord(1, first.desc, first.values)).toBe(true); // builds the nodes: a native row is only projected
    expect(first.desc.holeNodes.length).toBe(0); // both rows joined the template
    const types = first.desc.nodes.filter(node => node.kind === 0).map(node => node.type.name);
    expect(types.filter(name => name === 'LoomBadge').length).toBe(2); // the module's own and the one `./parts` names
    expect(first.values).toEqual(expect.arrayContaining([3, 'x', 'T']));
  });

  it('a component that is not native joins when it is a pure row, else makes the item a React row', () => {
    const rows = evaluate(compile(GENERIC));
    expect(project(rows.WithComposite, {title: 'T', v: 1})).toBe(Runtime.NOT_NATIVE);
    expect(project(rows.WithHooks, {title: 'T', v: 1})).toBe(Runtime.NOT_NATIVE);
    const pure = project(rows.WithPure, {title: 'T', v: 'in'});
    expect(pure).not.toBe(Runtime.NOT_NATIVE);
    expect(pure.values).toEqual(expect.arrayContaining(['T', 'in']));
  });

  it('host elements in conditional branches join the row', () => {
    const rows = evaluate(compile(GENERIC));
    const {writeRecord} = require('../../Renderer/loom/LoomBlock');
    const both = project(rows.WithBranches, {title: 'T', k: true, q: true, t: 'in'});
    expect(both).not.toBe(Runtime.NOT_NATIVE);
    expect(writeRecord(1, both.desc, both.values)).toBe(true);
    const none = project(rows.WithBranches, {title: 'T', k: false, q: false});
    expect(none).not.toBe(Runtime.NOT_NATIVE);
    expect(none.desc).not.toBe(both.desc);
  });

  it('a handler a native row cannot carry makes the item a React row, instead of being dropped', () => {
    const rows = evaluate(compile(GENERIC));
    const {writeRecord} = require('../../Renderer/loom/LoomBlock');
    const plain = project(rows.WithHandler, {title: 'T'});
    expect(writeRecord(1, plain.desc, plain.values)).toBe(true);
    const handled = project(rows.WithHandler, {title: 'T', onLayout: () => {}});
    expect(writeRecord(2, handled.desc, handled.values)).toBe(false);
  });
});
