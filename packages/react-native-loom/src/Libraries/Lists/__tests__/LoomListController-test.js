/**
 * LoomList's JS controller: the data diff as splice ops, native-row projection and its fallbacks, the background band,
 * the record writer's contract (same entries as a template instance, no handles) and the component's mount. The commit
 * buffer is mocked and records every write, so the assertions are about the words LoomList hands to native.
 *
 * @format
 */

'use strict';

global.__DEV__ = false;
global.RN$Bridgeless = true;
global.__fbBatchedBridgeConfig = {remoteModuleConfig: [], localModulesConfig: []};

const mockCalls = [];

jest.mock('../../Renderer/loom/LoomBuffer', () => {
  let templateId = 0;
  const record = name => jest.fn((...args) => mockCalls.push([name, ...args]));
  const writeProps = jest.fn((type, props) => {
    mockCalls.push(['props', type, props]);
    return 1;
  });
  return {
    OP_CREATE: 5,
    OP_CREATE_TEXT: 6,
    OP_TEXT: 8,
    OP_APPEND: 9,
    OP_INSERT: 10,
    OP_REMOVE: 11,
    OP_HIDE: 12,
    OP_UNHIDE: 13,
    OP_ADOPT: 14,
    sideIndex: value => value,
    writeProps,
    writeUpdate: jest.fn(),
    writeOp: jest.fn(),
    writeCreate: jest.fn(),
    writeCreateText: jest.fn(),
    writeWord: record('word'),
    writeStyle: record('style'),
    writeDynamicEntries: record('dynamic'),
    sameProps: () => false,
    defineTemplate: jest.fn(() => ++templateId),
    writeInstantiate: record('instantiate'),
    writeListRecordHead: record('recordHead'),
    writeListConfig: record('config'),
    writeListSplice: record('splice'),
    writeListRecordsHead: jest.fn((...args) => {
      mockCalls.push(['recordsHead', ...args]);
      return mockCalls.length;
    }),
    setListCount: record('count'),
    dropListRecordsHead: record('drop'),
    writeListCommand: record('command'),
    listWordCount: jest.fn(() => 0),
    truncateTo: jest.fn(),
    hasOps: () => true,
    commit: record('commit'),
    defineKey: name => name,
    defineType: name => name,
    styleTable: {attrs: {}, process: {}},
  };
});

jest.mock('../../Renderer/loom/LoomRNContract', () => require('../../../../tests/helpers/rnContract'));
jest.mock('react-native/Libraries/Utilities/NativePlatformConstantsIOS', () => ({
  __esModule: true,
  default: {getConstants: () => ({isTesting: true, reactNativeVersion: {major: 0, minor: 89, patch: 0}, osVersion: '1', interfaceIdiom: 'phone', forceTouchAvailable: false, systemName: 'iOS'})},
}));
jest.mock('react-native/Libraries/Components/TextInput/TextInputState', () => ({__esModule: true, default: {}}));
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
jest.mock('react-native', () => {
  const View = require('../../Components/View/View').default;
  const Text = require('../../Text/Text').default;
  return {
    View,
    Text,
    StyleSheet: {
      create: styles => styles,
      flatten: style => (Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style),
      absoluteFillObject: {},
    },
    Dimensions: {get: () => ({width: 400, height: 800})},
  };
});
jest.mock('../LoomListNativeComponent', () => ({__esModule: true, default: 'LoomListView'}), {virtual: true});

const babel = require('@babel/core');
const path = require('node:path');
const React = require('react');

/**
 * A module of LoomList rows, compiled the way an app's rows are: the Babel plugin folds the View/Text trees and marks
 * hook-free, hole-free components `loomRow` (plan 7.2 items 1-2).
 */
const SOURCE = `
import React, {useState} from 'react';
import {View, Text} from 'react-native';
export function Row({item}) {
  return <View style={{height: item.h}} opacity={item.o}><Text>{item.title}</Text></View>;
}
export function BranchRow({item}) {
  return item.big
    ? <View style={{height: 2}}><Text>{item.title}</Text></View>
    : <View style={{height: 1}}><Text>{item.title}</Text></View>;
}
export function HookRow({item}) {
  const [value] = useState(item.title);
  return <Text>{value}</Text>;
}
export function HoleyRow({item, children}) {
  return <View><Text>{item.title}</Text>{children}</View>;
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

function evaluate(code) {
  const module = {exports: {}};
  const needs = name => {
    if (name === 'react-native') {
      return require('react-native');
    }
    if (name === 'react' || name === 'react/jsx-runtime') {
      return require(name);
    }
    return require('../../Renderer/loom/LoomBlockRuntime');
  };
  new Function('module', 'exports', 'require', code)(module, module.exports, needs);
  return module.exports;
}


function lastCall(name) {
  for (let i = mockCalls.length - 1; i >= 0; i--) {
    if (mockCalls[i][0] === name) {
      return mockCalls[i];
    }
  }
  return null;
}

function calls(name) {
  return mockCalls.filter(call => call[0] === name);
}

function clearCalls() {
  mockCalls.length = 0;
}

const CONFIG = [0, 1, 0, 0, 0, 0, 0, 0, 64, 0, 1, 1, 1, 0, 0, 1, 0, 0, 0, 0, -1, 1];

function listState(data, overrides) {
  return {
    data,
    keyExtractor: item => item.id,
    renderItem: () => null,
    getItemType: undefined,
    getItemSpan: undefined,
    isStickyItem: undefined,
    extraData: undefined,
    config: CONFIG,
    nativeRows: true,
    initialScrollIndex: undefined,
    initialScrollKey: undefined,
    initialScrollAlign: undefined,
    initialScrollOffset: undefined,
    estimatedItemSize: 64,
    onEvent: () => {},
    ...overrides,
  };
}

function place(controller, state) {
  controller.placed({
    nativeTag: 5,
    container: {containerTag: 1},
    currentProps: {loomListState: state},
  });
}

const make = (...ids) => ids.map(id => ({id}));

function fresh({fold = true} = {}) {
  global.nativeFabricUIManager = {loomSettings: {jsRenderer: 'loom', jsFold: fold}, loomCommit: () => {}};
  const Registry = require('react-native/Libraries/Renderer/shims/ReactNativeViewConfigRegistry');
  for (const name of ['RCTView', 'RCTText', 'RCTVirtualText']) {
    try {
      Registry.get(name);
    } catch {
      Registry.register(name, () => ({uiViewClassName: name, validAttributes: {}}));
    }
  }
  const LoomListController = require('../LoomListController').LoomListController;
  return {
    rows: evaluate(compile(SOURCE)),
    Runtime: require('../../Renderer/loom/LoomBlockRuntime'),
    writeRecord: require('../../Renderer/loom/LoomBlock').writeRecord,
    LoomListController,
    controller: new LoomListController(),
  };
}

const renderRow = rows => info => React.createElement(rows.Row, {item: info.item});

beforeEach(() => {
  jest.resetModules();
  jest.useFakeTimers();
  global.__DEV__ = false;
  clearCalls();
});

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});

describe('the pure-row mark (markPureRows)', () => {
  it('marks a hook-free, hole-free folded component, including a conditional of blocks', () => {
    const {rows} = fresh();
    expect(rows.Row.loomRow).toBe(true);
    expect(rows.BranchRow.loomRow).toBe(true);
  });

  it('does not mark a component with a hook; a hole is marked and decided at projection', () => {
    const {rows} = fresh();
    expect(rows.HookRow.loomRow).toBeUndefined();
    expect(rows.HoleyRow.loomRow).toBe(true);
  });
});

describe('projection mode', () => {
  it('returns the descriptor and values of a folded tree', () => {
    const {rows, Runtime} = fresh();
    Runtime.setProjecting(true);
    try {
      const projected = rows.Row({item: {h: 40, o: 1, title: 'hi'}});
      expect(projected).not.toBe(Runtime.NOT_NATIVE);
      expect(projected.desc).toBeDefined();
      expect(Array.isArray(projected.values)).toBe(true);
    } finally {
      Runtime.setProjecting(false);
    }
  });

  it('returns NOT_NATIVE when folding is off', () => {
    // A fresh registry with `jsFold` off: projection must refuse rather than return something native cannot expand.
    const {rows, Runtime} = fresh({fold: false});
    Runtime.setProjecting(true);
    try {
      expect(rows.Row({item: {h: 40, o: 1, title: 'hi'}})).toBe(Runtime.NOT_NATIVE);
    } finally {
      Runtime.setProjecting(false);
    }
  });

  it('returns NOT_NATIVE for holes, an unfolded tree, or an element in a text slot', () => {
    const {rows, Runtime} = fresh();
    Runtime.setProjecting(true);
    try {
      expect(rows.HoleyRow({item: {title: 'hi'}, children: React.createElement('RCTView', {})})).toBe(Runtime.NOT_NATIVE);
      const element = rows.Row({item: {h: 40, o: 1, title: 'hi'}});
      expect(Runtime.block(element.desc, undefined, element.values, [{}])).toBe(Runtime.NOT_NATIVE);
      const values = element.values.slice();
      // The title is the dynamic text value of the Text child (the last value of this tree).
      values[values.length - 1] = React.createElement('RCTView', {});
      expect(Runtime.block(element.desc, undefined, values, null)).toBe(Runtime.NOT_NATIVE);
      element.desc.unfold = true;
      expect(Runtime.block(element.desc, undefined, element.values, null)).toBe(Runtime.NOT_NATIVE);
    } finally {
      Runtime.setProjecting(false);
    }
  });
});

describe('writeRecord', () => {
  it('writes the template plan entries and no handle values', () => {
    const {rows, Runtime, writeRecord} = fresh();
    Runtime.setProjecting(true);
    let projected;
    try {
      projected = rows.Row({item: {h: 40, o: 0.5, title: 'hi'}});
    } finally {
      Runtime.setProjecting(false);
    }
    const values = projected.values;
    clearCalls();
    expect(writeRecord(7, projected.desc, values)).toBe(true);

    const head = calls('recordHead');
    expect(head.length).toBe(1);
    expect(head[0][1]).toBe(7);
    expect(head[0][2]).toBe(projected.desc.templateId);

    // The same entries a template instance sends: the root View's dynamic props and style, then the Text's inline
    // text. The template plan is the walk placeTemplate uses; no node has an own handle here.
    const desc = projected.desc;
    const root = desc.nodes[0];
    const rootPlan = desc.templatePlans[0];
    const text = desc.nodes[1];
    const expected = [
      ['dynamic', root.type, root.dynamic, values, true], // the last argument enables press slots
      ['style', values[rootPlan.styleSlot]],
      ['word', values[text.children[0].textSlot]],
    ];
    expect(mockCalls.filter(call => ['dynamic', 'style', 'word', 'props'].includes(call[0]))).toEqual(expected);
    expect(calls('word').length).toBe(1); // no handle word may reach the record
  });
});

describe('a record template id', () => {
  it('is 0 for a React row, whatever made it one', () => {
    const {rows, controller, Runtime} = fresh();
    const data = make('a', 'b', 'c');
    const state = overrides => listState(data, overrides);

    // A component the compiler did not mark: it may have hooks or a shape that cannot be native.
    controller.data = data;
    controller.state = state({renderItem: info => React.createElement(rows.HookRow, {item: info.item})});
    controller._project(controller.state, 0, 7);
    expect(lastCall('recordHead').slice(1, 3)).toEqual([7, 0]);

    // A marked component whose projection is not native this time (a hole, an element in a text slot, folding off).
    const notNative = () => Runtime.NOT_NATIVE;
    notNative.loomRow = true;
    controller.state = state({renderItem: () => React.createElement(notNative)});
    clearCalls();
    controller._project(controller.state, 0, 7);
    expect(lastCall('recordHead').slice(1, 3)).toEqual([7, 0]);

    // A marked component that throws while projecting.
    const throws = () => {
      throw new Error('row projection failed');
    };
    throws.loomRow = true;
    controller.state = state({renderItem: () => React.createElement(throws)});
    clearCalls();
    controller._project(controller.state, 0, 7);
    expect(lastCall('recordHead').slice(1, 3)).toEqual([7, 0]);

    // A native row: a real template id.
    controller.state = state({renderItem: renderRow(rows)});
    clearCalls();
    controller._project(controller.state, 0, 7);
    const head = lastCall('recordHead');
    expect(head[1]).toBe(7);
    expect(head[2]).toBeGreaterThan(0);
  });
});

describe('the controller and the data diff', () => {
  it('writes a config, one splice and near rows on the first mount', () => {
    const {rows, controller} = fresh();
    const data = make('a', 'b', 'c');
    place(controller, listState(data, {renderItem: renderRow(rows)}));

    const config = lastCall('config');
    expect(config[1]).toBe(5);
    expect(config[2]).toEqual(CONFIG);
    const splice = lastCall('splice');
    expect(splice[1]).toBe(5);
    expect(splice[2]).toBe(0); // start
    expect(splice[3]).toBe(0); // deleteCount
    expect(splice[4]).toEqual([1, 2, 3]); // interned a, b, c
    expect(calls('recordHead').length).toBeGreaterThan(0);
  });

  it('sends an append, a prepend and a middle removal as one splice each', () => {
    const {rows, controller} = fresh();
    const state = data => listState(data, {renderItem: renderRow(rows)});
    let data = make('a', 'b', 'c');
    place(controller, state(data));

    clearCalls();
    data = [...data, {id: 'd'}];
    controller.updated({}, {loomListState: state(data)});
    expect(lastCall('splice').slice(1, 5)).toEqual([5, 3, 0, [4]]);

    clearCalls();
    data = [{id: 'z'}, ...data];
    controller.updated({}, {loomListState: state(data)});
    expect(lastCall('splice').slice(1, 5)).toEqual([5, 0, 0, [5]]);

    clearCalls();
    data = [data[0], data[2], data[3], data[4]];
    controller.updated({}, {loomListState: state(data)});
    expect(lastCall('splice').slice(1, 5)).toEqual([5, 1, 1, []]);
  });

  it('re-projects only the maybe-changed rows near the anchor and the edges on a refetch', () => {
    const {rows, controller} = fresh();
    const state = data => listState(data, {renderItem: renderRow(rows)});
    const data = make(...Array.from({length: 60}, (_, i) => 'k' + String(i)));
    place(controller, state(data));
    controller.handleEvent({type: 'window', keys: [], anchorIndex: 3});
    clearCalls();

    // New objects, same keys: no new rows, only maybe-changed ones.
    const refetched = data.map(item => ({id: item.id}));
    controller.updated({}, {loomListState: state(refetched)});
    const splice = lastCall('splice');
    expect(splice[2]).toBe(60); // start = old length: nothing inserted or removed
    expect(splice[3]).toBe(0);
    expect(splice[4]).toEqual([]);

    const projected = calls('recordHead').map(call => call[1]);
    // Indices within NOW_AROUND (24) of the anchor, plus NOW_EDGE (16) at both ends.
    const expected = [];
    for (let i = 0; i < 60; i++) {
      if (Math.abs(i - 3) <= 24 || i < 16 || i >= 60 - 16) {
        expected.push(i + 1); // the interner's ids follow the data order
      }
    }
    expect(projected.sort((a, b) => a - b)).toEqual(expected.sort((a, b) => a - b));
  });

  it('maps getItemType to record types and getItemSpan and isStickyItem to their flags', () => {
    const {rows, controller} = fresh();
    place(
      controller,
      listState(make('a', 'b', 'c'), {
        renderItem: renderRow(rows),
        getItemType: item => (item.id === 'b' ? 'b' : 'a'),
        getItemSpan: item => (item.id === 'b' ? 'full' : 1),
        isStickyItem: item => item.id === 'c',
      }),
    );
    const splice = lastCall('splice');
    const types = splice[5];
    const flags = splice[6];
    // a and c share a type; b has its own type id.
    expect(types[0]).toBe(types[2]);
    expect(types[1]).not.toBe(types[0]);
    // RowFlag::FullSpan = 1, RowFlag::Sticky = 2 (LoomListTypes.h).
    expect(flags[0]).toBe(0);
    expect(flags[1] & 1).toBe(1);
    expect(flags[2] & 2).toBe(2);
  });

  it('re-projects the band when extraData changes, and not when its identity is unchanged', () => {
    const {rows, controller} = fresh();
    const data = make(...Array.from({length: 40}, (_, i) => 'k' + String(i)));
    const state = extra => listState(data, {renderItem: renderRow(rows), extraData: extra});
    place(controller, state({on: false}));
    jest.runAllTimers();
    clearCalls();

    controller.updated({}, {loomListState: state({on: true})});
    jest.runAllTimers();
    expect(calls('recordsHead').length).toBeGreaterThan(0);

    const same = {on: true};
    controller.updated({}, {loomListState: state(same)});
    jest.runAllTimers();
    clearCalls();
    controller.updated({}, {loomListState: state(same)});
    jest.runAllTimers();
    expect(calls('recordsHead').length).toBe(0);
  });

  it('sends a replaced data set as one whole-list splice', () => {
    const {rows, controller} = fresh();
    const state = data => listState(data, {renderItem: renderRow(rows)});
    place(controller, state(make('a', 'b')));
    clearCalls();
    controller.updated({}, {loomListState: state(make('x', 'y', 'z'))});
    const splice = lastCall('splice');
    expect(splice[2]).toBe(0); // covers the whole old list
    expect(splice[3]).toBe(2);
    expect(splice[4]).toEqual([3, 4, 5]); // x, y, z
  });

  it('starts an end-aligned list at its last row and follows the anchor native reports', () => {
    const {rows, controller} = fresh();
    const data = make('a', 'b', 'c');
    const config = CONFIG.map((value, index) => (index === 9 ? 1 : value));
    place(controller, listState(data, {renderItem: renderRow(rows), config}));
    expect(controller.anchorIndex).toBe(2);

    controller.handleEvent({type: 'anchor', key: 1, index: 1, offset: 0});
    expect(controller.anchorIndex).toBe(1);
  });

  it('derives duplicate keys in production and also reports them in development', () => {
    const {rows, controller} = fresh();
    const state = data => listState(data, {renderItem: renderRow(rows)});

    global.__DEV__ = true;
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    place(controller, state(make('a', 'a', 'b')));
    expect(error).toHaveBeenCalled();
    expect(lastCall('splice')[4]).toEqual([1, 2, 3]); // a, a#2 and b each get an id
    error.mockRestore();
    global.__DEV__ = false;

    const {LoomListController} = fresh();
    const plain = new LoomListController();
    clearCalls();
    place(plain, state(make('a', 'a')));
    expect(lastCall('splice')[4]).toEqual([1, 2]); // a, a#2: every item still renders
  });
});

describe('imperative scroll commands', () => {
  it('marks animated scrolls in the command word, and leaves plain jumps unmarked', () => {
    const {rows, controller} = fresh();
    place(controller, listState(make('a', 'b', 'c'), {renderItem: renderRow(rows)}));
    clearCalls();
    controller.scrollToIndex(2, 'center', 5, true);
    expect(lastCall('command').slice(1)).toEqual([5, 1, 2, 1 + 8, 5]);
    controller.scrollToIndex(2, 'center', 5, false);
    expect(lastCall('command').slice(1)).toEqual([5, 1, 2, 1, 5]);
    controller.scrollToKey('b', 'end', 0, true);
    expect(lastCall('command').slice(1)).toEqual([5, 2, 2, 2 + 8, 0]);
    controller.scrollToOffset(120, true);
    expect(lastCall('command').slice(1)).toEqual([5, 3, 120, 1, 0]);
    controller.scrollToEnd(true);
    expect(lastCall('command').slice(1)).toEqual([5, 4, 1, 0, 0]);
    controller.scrollToStart(false);
    expect(lastCall('command').slice(1)).toEqual([5, 5, 0, 0, 0]);
  });
});

describe('native events', () => {
  it('answers a need with the requested records and commits them', () => {
    const {rows, controller} = fresh();
    place(controller, listState(make('a', 'b', 'c'), {renderItem: renderRow(rows)}));
    clearCalls();
    controller.handleEvent({type: 'need', keys: [2]});
    expect(calls('recordHead').map(call => call[1])).toEqual([2]);
    expect(lastCall('commit')).not.toBeNull();
  });

  it('reports the window to React rows by name and updates the anchor', () => {
    const {rows, controller} = fresh();
    const windows = [];
    controller.onWindow = keys => windows.push(keys);
    place(controller, listState(make('a', 'b', 'c'), {renderItem: renderRow(rows)}));
    controller.handleEvent({type: 'window', keys: [1, 2], anchorIndex: 1});
    expect(windows[windows.length - 1]).toEqual(['a', 'b']);
    expect(controller.anchorIndex).toBe(1);
  });
});

describe('the background band', () => {
  it('projects nearest-first in chunks of at most CHUNK_ROWS', () => {
    const {rows, controller} = fresh();
    const data = make(...Array.from({length: 400}, (_, i) => 'k' + String(i)));
    place(controller, listState(data, {renderItem: renderRow(rows)}));

    clearCalls();
    jest.runOnlyPendingTimers();
    const firstChunk = calls('recordHead').map(call => call[1]);
    expect(firstChunk.length).toBeGreaterThan(0);
    expect(firstChunk.length).toBeLessThanOrEqual(20); // CHUNK_ROWS
    expect(lastCall('commit')).not.toBeNull();
    // Nearest first: the first projected row is close to the anchor, the last one is farther.
    expect(Math.min(...firstChunk)).toBeLessThan(30);

    clearCalls();
    jest.runOnlyPendingTimers();
    const secondChunk = calls('recordHead').map(call => call[1]);
    expect(secondChunk.length).toBeGreaterThan(0);
    expect(secondChunk).not.toEqual(firstChunk); // the next chunk answers the next rows
  });

  it('drops a chunk scheduled for an older data version', () => {
    const {rows, controller} = fresh();
    const state = data => listState(data, {renderItem: renderRow(rows)});
    const data = make(...Array.from({length: 400}, (_, i) => 'k' + String(i)));
    place(controller, state(data));
    // The first chunk is still pending (a timer). A data change bumps the version; the scheduled chunk must see the
    // mismatch and write nothing.
    controller.updated({}, {loomListState: state(data.map(item => ({...item})))});
    clearCalls();
    jest.runOnlyPendingTimers();
    expect(calls('recordHead').length).toBe(0);
  });
});

describe('the LoomList component', () => {
  it('renders no cells before native asks when its rows can be native', () => {
    const {rows} = fresh();
    const LoomList = require('../LoomList');
    const TestRenderer = require('react-test-renderer');
    const data = make('a', 'b', 'c');
    let tree;
    TestRenderer.act(() => {
      tree = TestRenderer.create(
        React.createElement(LoomList, {
          data,
          keyExtractor: item => item.id,
          renderItem: renderRow(rows),
        }),
      );
    });
    // Native decides which rows are React rows; until its first window event there is nothing to mount (the initial
    // cells would pile over the native rows of the same keys).
    expect(
      tree.root.findAll(node => typeof node.props.nativeID === 'string' && node.props.nativeID.startsWith('loomcell:')),
    ).toEqual([]);
    tree.unmount();
  });

  it('forwards onScroll unchanged, so a scroll worklet reads the reported offset', () => {
    const {rows} = fresh();
    const LoomList = require('../LoomList');
    const TestRenderer = require('react-test-renderer');
    const seen = [];
    let tree;
    TestRenderer.act(() => {
      tree = TestRenderer.create(
        React.createElement(LoomList, {
          data: make('a', 'b'),
          keyExtractor: item => item.id,
          renderItem: renderRow(rows),
          onScroll: event => seen.push(event.nativeEvent.contentOffset.y),
          scrollEventThrottle: 16,
        }),
      );
    });
    const host = tree.root.findByType('LoomListView');
    // The host sends the reported (virtual) offset; the handler is the app's, untouched (Reanimated's worklet path).
    TestRenderer.act(() => host.props.onScroll({nativeEvent: {contentOffset: {x: 0, y: 120}}}));
    expect(seen).toEqual([120]);
    expect(host.props.scrollEventThrottle).toBe(16);
    tree.unmount();
  });

  it('wraps the header and footer as chrome rows and an empty list as its empty row', () => {
    const {rows} = fresh();
    const LoomList = require('../LoomList');
    const TestRenderer = require('react-test-renderer');
    const chrome = () => React.createElement('RCTView', null);
    let tree;
    TestRenderer.act(() => {
      tree = TestRenderer.create(
        React.createElement(LoomList, {
          data: make('a', 'b'),
          keyExtractor: item => item.id,
          renderItem: renderRow(rows),
          ListHeaderComponent: chrome,
          ListFooterComponent: chrome,
        }),
      );
    });
    let host = tree.root.findByType('LoomListView');
    let data = host.props.loomListState.data;
    expect(data.length).toBe(4);
    expect(data[0].loomChrome).toBe('header');
    expect(data[3].loomChrome).toBe('footer');
    tree.unmount();

    TestRenderer.act(() => {
      tree = TestRenderer.create(
        React.createElement(LoomList, {
          data: [],
          keyExtractor: item => item.id,
          renderItem: renderRow(rows),
          ListEmptyComponent: chrome,
        }),
      );
    });
    host = tree.root.findByType('LoomListView');
    data = host.props.loomListState.data;
    expect(data.length).toBe(1);
    expect(data[0].loomChrome).toBe('empty');
    tree.unmount();
  });

  it('exposes itself to screen readers as a list with its row count', () => {
    const {rows} = fresh();
    const LoomList = require('../LoomList');
    const TestRenderer = require('react-test-renderer');
    let tree;
    TestRenderer.act(() => {
      tree = TestRenderer.create(
        React.createElement(LoomList, {
          data: make('a', 'b'),
          keyExtractor: item => item.id,
          renderItem: renderRow(rows),
          ListHeaderComponent: () => React.createElement('RCTView', null),
        }),
      );
    });
    const host = tree.root.findByType('LoomListView');
    expect(host.props.accessibilityRole).toBe('list');
    // The count includes the chrome rows, which are rows of the list like any other.
    expect(host.props.loomItemCount).toBe(3);
    expect(host.props.loomItemCount).toBe(host.props.loomListState.data.length);
    tree.unmount();
  });

  it('flattens sections into rows and marks sticky section headers', () => {
    const {rows} = fresh();
    const LoomList = require('../LoomList');
    const TestRenderer = require('react-test-renderer');
    const sections = [
      {key: 's1', data: make('a', 'b')},
      {key: 's2', data: make('c')},
    ];
    let tree;
    TestRenderer.act(() => {
      tree = TestRenderer.create(
        React.createElement(LoomList, {
          sections,
          keyExtractor: item => item.id,
          renderItem: renderRow(rows),
          renderSectionHeader: ({section}) => React.createElement(rows.Row, {item: {h: 20, o: 1, title: section.key}}),
          stickySectionHeaders: true,
        }),
      );
    });
    const host = tree.root.findByType('LoomListView');
    const state = host.props.loomListState;
    // Two section headers and three items: one keyed sequence for the core.
    expect(state.data.length).toBe(5);
    expect(state.data[0].loomSection).toBe('header');
    expect(state.data[3].loomSection).toBe('header');
    expect(state.isStickyItem(state.data[0], 0)).toBe(true);
    expect(state.isStickyItem(state.data[1], 1)).toBe(false);
    expect(state.config[18]).toBe(1);
    tree.unmount();
  });

  it('maps the layout props to the core config words', () => {
    const {rows} = fresh();
    const LoomList = require('../LoomList');
    const TestRenderer = require('react-test-renderer');
    let tree;
    TestRenderer.act(() => {
      tree = TestRenderer.create(
        React.createElement(LoomList, {
          data: make('a', 'b', 'c', 'd'),
          keyExtractor: item => item.id,
          renderItem: renderRow(rows),
          numColumns: 3,
          columnGap: 5,
          itemGap: 7,
          estimatedItemSize: 90,
          reorderable: true,
          reorderScope: 'section',
          alignItemsAtEnd: true,
          keepEdgesWarm: false,
          maintainScrollAtEnd: {threshold: 0.2},
          contentContainerStyle: {paddingTop: 4, paddingBottom: 6},
        }),
      );
    });
    const host = tree.root.findByType('LoomListView');
    const config = host.props.loomListState.config;
    expect(config[0]).toBe(1); // grid
    expect(config[1]).toBe(3); // columns
    expect(config[2]).toBe(5); // columnGap
    expect(config[3]).toBe(7); // itemGap
    expect(config[4]).toBe(4); // padStart from contentContainerStyle
    expect(config[5]).toBe(6); // padEnd
    expect(config[8]).toBe(90); // estimatedItemSize
    expect(config[9]).toBe(1); // alignItemsAtEnd
    expect(config[10]).toBe(0); // keepEdgesWarm: false
    expect(config[16]).toBe(1); // reorderable
    expect(config[17]).toBe(1); // reorderScope: section
    expect(config[20]).toBe(0.2); // maintainScrollAtEnd threshold
    tree.unmount();
  });

  it('forwards viewability, start-reached and end-reached events to the app callbacks', () => {
    const {rows} = fresh();
    const LoomList = require('../LoomList');
    const TestRenderer = require('react-test-renderer');
    const seen = {viewable: null, start: null, end: null};
    let tree;
    TestRenderer.act(() => {
      tree = TestRenderer.create(
        React.createElement(LoomList, {
          data: make('a', 'b'),
          keyExtractor: item => item.id,
          renderItem: renderRow(rows),
          onViewableItemsChanged: info => (seen.viewable = info),
          onStartReached: info => (seen.start = info),
          onEndReached: info => (seen.end = info),
        }),
      );
    });
    const host = tree.root.findByType('LoomListView');
    // The host's placed()/updated() calls drive the controller in a real mount; this test renderer has none, so place
    // the state by hand before delivering the native events.
    place(host.props.loomListController, host.props.loomListState);
    // Native sends the interned keys; the controller maps them to names before the app callback sees them.
    const b = host.props.loomListController.interner.intern('b');
    TestRenderer.act(() => host.props.onLoomListEvent({nativeEvent: {type: 'viewable', entered: [b], left: []}}));
    expect(seen.viewable.viewableItems.map(entry => entry.item.id)).toEqual(['b']);
    TestRenderer.act(() => host.props.onLoomListEvent({nativeEvent: {type: 'startReached', distance: 12}}));
    expect(seen.start).toEqual({distanceFromStart: 12});
    TestRenderer.act(() => host.props.onLoomListEvent({nativeEvent: {type: 'endReached', distance: 34}}));
    expect(seen.end).toEqual({distanceFromEnd: 34});
    tree.unmount();
  });

  it('reads a refreshControl element into host props and runs its onRefresh on the refresh event', () => {
    const {rows} = fresh();
    const LoomList = require('../LoomList');
    const TestRenderer = require('react-test-renderer');
    let refreshes = 0;
    let tree;
    TestRenderer.act(() => {
      tree = TestRenderer.create(
        React.createElement(LoomList, {
          data: make('a', 'b'),
          keyExtractor: item => item.id,
          renderItem: renderRow(rows),
          refreshControl: React.createElement('RefreshControl', {
            refreshing: false,
            onRefresh: () => {
              refreshes++;
            },
            tintColor: '#ff8800',
            title: 'Pull to refresh',
          }),
        }),
      );
    });
    const host = tree.root.findByType('LoomListView');
    // A real mount runs placed(); the test renderer has no native host, so place the state by hand.
    place(host.props.loomListController, host.props.loomListState);
    expect(host.props.refreshControl).toBeUndefined();
    expect(host.props.loomRefresh).toBe(true);
    expect(host.props.loomRefreshing).toBe(false);
    expect(host.props.loomRefreshTint).toBe('#ff8800');
    expect(host.props.loomRefreshTitle).toBe('Pull to refresh');
    TestRenderer.act(() => host.props.onLoomListEvent({nativeEvent: {type: 'refresh'}}));
    expect(refreshes).toBe(1);
    tree.unmount();
  });

  it('warns once when a prop outside v1 is passed', () => {
    global.__DEV__ = true;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const {rows} = fresh();
    const LoomList = require('../LoomList');
    const TestRenderer = require('react-test-renderer');
    let tree;
    TestRenderer.act(() => {
      tree = TestRenderer.create(
        React.createElement(LoomList, {
          data: make('a'),
          keyExtractor: item => item.id,
          renderItem: renderRow(rows),
          inverted: true,
        }),
      );
    });
    expect(warn.mock.calls.some(call => String(call[0]).includes('inverted'))).toBe(true);
    tree.unmount();
    warn.mockRestore();
    global.__DEV__ = false;
  });

  it('mounts a horizontal LoomList inside a vertical row (nested React-row lists)', () => {
    const {rows} = fresh();
    const LoomList = require('../LoomList');
    const TestRenderer = require('react-test-renderer');
    const outer = ['r0', 'r1', 'r2'].map(id => ({id, cards: [{id: id + '-a'}, {id: id + '-b'}]}));
    const card = ({item}) => React.createElement(rows.Row, {item: {h: 20, o: 1, title: item.id}});
    let tree;
    TestRenderer.act(() => {
      tree = TestRenderer.create(
        React.createElement(LoomList, {
          data: outer,
          keyExtractor: item => item.id,
          nativeRows: false,
          renderItem: ({item}) =>
            React.createElement(LoomList, {
              data: item.cards,
              horizontal: true,
              nativeRows: false,
              keyExtractor: cardItem => cardItem.id,
              renderItem: card,
            }),
        }),
      );
    });
    const hosts = tree.root.findAllByType('LoomListView');
    expect(hosts.length).toBeGreaterThanOrEqual(1 + outer.length);
    const inner = tree.root.findAll(node => node.type === 'LoomListView' && node.props.horizontal === true);
    expect(inner.length).toBeGreaterThanOrEqual(outer.length);
    // The inner list's own cells are laid out as cells inside it (its own keys).
    const innerCells = tree.root.findAll(
      node => typeof node.props.nativeID === 'string' && node.props.nativeID.startsWith('loomcell:'),
    );
    expect(innerCells.length).toBeGreaterThan(0);
    tree.unmount();
  });

  it('mounts its host with the controller state and renders React-row cells keyed by the item key', () => {
    const {rows} = fresh();
    const LoomList = require('../LoomList');
    const TestRenderer = require('react-test-renderer');
    const data = make('a', 'b', 'c');
    let tree;
    TestRenderer.act(() => {
      tree = TestRenderer.create(
        React.createElement(LoomList, {
          data,
          keyExtractor: item => item.id,
          renderItem: renderRow(rows),
          nativeRows: false,
        }),
      );
    });
    const hosts = tree.root.findAllByType('LoomListView');
    expect(hosts.length).toBe(1);
    expect(hosts[0].props.loomListState).toBeDefined();
    expect(hosts[0].props.loomListController).toBeDefined();
    const ids = new Set();
    tree.root.findAll(node => {
      if (typeof node.props.nativeID === 'string' && node.props.nativeID.startsWith('loomcell:')) {
        ids.add(node.props.nativeID);
      }
      return false;
    });
    expect([...ids].sort()).toEqual(['loomcell:1', 'loomcell:2', 'loomcell:3']);
    tree.unmount();
  });
});
