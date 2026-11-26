/**
 * Snapshots and folding. A folded block records the nodes an unfolded render would have (same host type, native
 * type, props digest and text), so a screen captured from a folded launch hydrates an unfolded render with the
 * same hits; and a launch that replayed a snapshot does not fold, so React hydrates the replay view for view.
 */
'use strict';

global.__DEV__ = false;
global.RN$Bridgeless = true;
global.__fbBatchedBridgeConfig = {remoteModuleConfig: [], localModulesConfig: []};

jest.mock('../LoomBuffer', () => ({
  OP_CREATE: 5, OP_CREATE_TEXT: 6, OP_TEXT: 8, OP_APPEND: 9, OP_INSERT: 10, OP_REMOVE: 11, OP_HIDE: 12, OP_UNHIDE: 13, OP_ADOPT: 14,
  sideIndex: value => value, writeProps: jest.fn(() => 0), writeUpdate: jest.fn(), writeOp: jest.fn(), writeCreate: jest.fn(),
  writeCreateText: jest.fn(), sameProps: (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(key => a[key] === b[key]),
  hasOps: () => false, commit: jest.fn(), takeProfile: () => null,
  defineKey: name => name, defineType: name => name, styleTable: {attrs: {}, process: {}},
}));
jest.mock('../LoomRNContract', () => require('../../../../../tests/helpers/rnContract'));
jest.mock('react-native/Libraries/Renderer/shims/ReactFabric', () => ({
  __esModule: true,
  default: new Proxy({}, {get: (_, key) => (...args) => require('../LoomRenderer')[key](...args)}),
}));
jest.mock('react-native/Libraries/Utilities/NativePlatformConstantsIOS', () => ({
  __esModule: true,
  default: {getConstants: () => ({isTesting: true, reactNativeVersion: {major: 0, minor: 89, patch: 0}, osVersion: '1', interfaceIdiom: 'phone', forceTouchAvailable: false, systemName: 'iOS'})},
}));
jest.mock('react-native/Libraries/Components/TextInput/TextInputState', () => ({__esModule: true, default: {}}));
jest.mock('react-native/Libraries/Components/View/ViewNativeComponent', () => ({__esModule: true, default: 'RCTView'}));
jest.mock('../../../../../../../node_modules/react-native/src/private/webapis/dom/nodes/specs/NativeDOM', () => ({
  __esModule: true,
  default: require('../../../../../tests/helpers/fakeNativeDOM'),
}));

// The JSX runtime loads RN's own `View` and `Text` from the materialized tree; they are stand-ins here.
jest.mock('../../../Components/View/View', () => ({__esModule: true, default: function View() {}, loomHostViewProps: props => props}));
jest.mock('../../../Components/View/ViewNativeComponent', () => ({__esModule: true, default: 'RCTView'}), {virtual: true});
jest.mock('../../../Text/TextNativeComponent', () => ({NativeText: 'RCTText', NativeVirtualText: 'RCTVirtualText'}), {virtual: true});
jest.mock('../../../Text/Text', () => ({__esModule: true, default: function Text() {}, loomHostTextProps: props => props, loomBlockTextProps: props => ({...props})}), {virtual: true});

const {setup} = require('../../../../../tests/helpers/eventsHarness');

/** A fresh registry with snapshots on; `calls.capture` collects what JS hands native. */
function build(settings) {
  const captured = [];
  const h = setup(true, {
    settings: {snapshot: true, ...settings},
    extra: {
      loomSnapshotReplayed: () => false,
      loomSnapshotCapture: (rootTag, route, list) => captured.push({route, list}),
    },
  });
  const Registry = require('react-native/Libraries/Renderer/shims/ReactNativeViewConfigRegistry');
  Registry.register('RCTText', () => ({uiViewClassName: 'RCTText', validAttributes: {}}));
  Registry.register('RCTVirtualText', () => ({uiViewClassName: 'RCTVirtualText', validAttributes: {}}));
  const real = require('react/jsx-runtime');
  const Fold = require('../../../../../tests/helpers/foldBuilder');
  Fold.init('RCTView', real);
  const Snapshot = require('../LoomSnapshot');
  const kids = list => (list.length === 1 ? list[0] : list);
  const folded = (type, props, list = []) => Fold.fold(real, type, list.length === 0 ? props : {...props, children: kids(list)}, undefined, list.length > 1 ? real.jsxs : real.jsx);
  const plain = (type, props, ...list) => h.React.createElement(type, props, ...list);
  Object.assign(h, {captured, Snapshot, Fold, real, folded, plain});
  return h;
}

/** The rows a capture sends, without the tags (which differ between a folded and an unfolded tree), in a stable order. */
function rows(list) {
  return list
    .map(row => JSON.stringify([row[1], row[2], row[3], row[4]]))
    .sort();
}

/** The same screen as a folded tree and as plain host elements. */
function screens(h) {
  const {folded: f, plain: p} = h;
  const title = text => [
    f('LoomText', {style: {fontSize: 14}}, ['Title ', f('LoomText', {style: {fontWeight: 'bold'}}, [text])]),
    p('LoomText', {style: {fontSize: 14}}, 'Title ', p('LoomText', {style: {fontWeight: 'bold'}}, text)),
  ];
  return text => {
    const [a, b] = title(text);
    return [
      f('RCTView', {style: {flex: 1}, nativeID: 'x'}, [a, f('RCTView', {opacity: 0.5, onTouchStart: () => {}}, [f('LoomText', {}, ['plain text'])])]),
      p('RCTView', {style: {flex: 1}, nativeID: 'x'}, b, p('RCTView', {opacity: 0.5, onTouchStart: () => {}}, p('LoomText', {}, 'plain text'))),
    ];
  };
}

describe('capture from a folded block', () => {
  let h;
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => jest.useRealTimers());

  function captureOf(makeElement) {
    h = build({});
    h.mount(makeElement(h));
    h.Snapshot.capture('route');
    expect(h.captured.length).toBe(1);
    return h.captured[0].list;
  }

  it('records the same host types, native types, prop digests and texts as an unfolded render', () => {
    expect(screens(build({}))('hello')[0].type.startsWith('LoomBlock')).toBe(true);
    const foldedRows = captureOf(probe => screens(probe)('hello')[0]);
    const plainRows = captureOf(probe => screens(probe)('hello')[1]);
    expect(foldedRows.length).toBeGreaterThan(5);
    expect(rows(foldedRows)).toEqual(rows(plainRows));
  });

  it('keeps the records equal after the folded text and props change', () => {
    h = build({});
    const make = screens(h);
    h.mount(make('one')[0]);
    h.update(make('two')[0]);
    h.Snapshot.capture('folded');
    const foldedRows = h.captured[0].list;
    h = build({});
    const makePlain = screens(h);
    h.mount(makePlain('one')[1]);
    h.update(makePlain('two')[1]);
    h.Snapshot.capture('plain');
    expect(rows(foldedRows)).toEqual(rows(h.captured[0].list));
  });

  it('records the nodes of a block that sits in a hole of another block', () => {
    h = build({});
    const {folded: f, plain: p, React} = h;
    function Part() {
      return f('RCTView', {opacity: 0.25}, [f('LoomText', {}, ['inner'])]);
    }
    function PlainPart() {
      return p('RCTView', {opacity: 0.25}, p('LoomText', {}, 'inner'));
    }
    h.mount(f('RCTView', {}, [f('RCTView', {}), h.real.jsx(Part, {})]));
    h.Snapshot.capture('folded');
    const foldedRows = h.captured[0].list;
    h = build({});
    h.mount(h.plain('RCTView', {}, h.plain('RCTView', {}), h.React.createElement(PlainPart)));
    h.Snapshot.capture('plain');
    expect(rows(foldedRows)).toEqual(rows(h.captured[0].list));
    expect(React).toBeDefined();
  });
});

describe('a launch that replayed a snapshot', () => {
  it('does not fold, so React hydrates the replayed views one for one', () => {
    const h = build({jsRenderer: 'loom', jsFold: true});
    const Runtime = require('../LoomJsxRuntime');
    // The compiled blocks (LoomBlockRuntime) fold only while this is true; the runtime fold is off.
    expect(Runtime.isFolding()).toBe(true);
    h.Snapshot.setReplayed(true);
    expect(Runtime.isFolding()).toBe(false);
    h.Snapshot.setReplayed(false);
    expect(Runtime.isFolding()).toBe(true);
  });
});
