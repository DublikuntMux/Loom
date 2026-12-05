/**
 * Animated on Loom: every animation runs natively (`animatedForceNativeDriver` on, with C++ Native Animated and the
 * shared animation backend), and the parts of the API that run in JavaScript keep working:
 * - a native `Animated.loop` still calls its finish callback (AnimatedImplementation.js);
 * - `Animated.event` keeps the driver it asks for, so a JS-driven event is a plain function (AnimatedEvent.js);
 * - `__getValue()` reads native's value while native drives it, and JavaScript's otherwise (nodes/AnimatedValue.js);
 * - an Animated value on a plain host view connects that view, as on `Animated.View` (LoomAnimated.js).
 */
'use strict';

global.RN$Bridgeless = true;
global.__fbBatchedBridgeConfig = {remoteModuleConfig: [], localModulesConfig: []};

jest.mock('../../Renderer/loom/LoomBuffer', () => ({
  OP_CREATE: 5, OP_CREATE_TEXT: 6, OP_TEXT: 8, OP_APPEND: 9, OP_INSERT: 10, OP_REMOVE: 11, OP_HIDE: 12, OP_UNHIDE: 13, OP_ADOPT: 14,
  sideIndex: value => value, writeProps: jest.fn(() => 0), writeUpdate: jest.fn(), writeOp: jest.fn(), writeCreate: jest.fn(),
  writeCreateText: jest.fn(), sameProps: () => false, hasOps: () => false, commit: jest.fn(), takeProfile: () => null,
  defineKey: name => name, defineType: name => name, styleTable: {attrs: {}, process: {}},
}));
jest.mock('../../Renderer/loom/LoomRNContract', () => require('../../../../tests/helpers/rnContract'));
jest.mock('react-native/Libraries/Renderer/shims/ReactFabric', () => ({
  __esModule: true,
  default: new Proxy({}, {get: (_, key) => (...args) => require('../../Renderer/loom/LoomRenderer')[key](...args)}),
}));
jest.mock('react-native/Libraries/Utilities/NativePlatformConstantsIOS', () => ({
  __esModule: true,
  default: {getConstants: () => ({isTesting: true, reactNativeVersion: {major: 0, minor: 89, patch: 0}, osVersion: '1', interfaceIdiom: 'phone', forceTouchAvailable: false, systemName: 'iOS'})},
}));
jest.mock('react-native/Libraries/Components/View/ViewNativeComponent', () => ({__esModule: true, default: 'RCTView'}));
jest.mock('react-native/Libraries/Components/TextInput/TextInputState', () => ({__esModule: true, default: {}}));
jest.mock('../../../../../../node_modules/react-native/src/private/webapis/dom/nodes/specs/NativeDOM', () => ({
  __esModule: true,
  default: require('../../../../tests/helpers/fakeNativeDOM'),
}));
// Upstream modules read Loom's flags (as in an app's materialized tree), with the native flags Loom sets.
jest.mock('../../../../../../node_modules/react-native/src/private/featureflags/ReactNativeFeatureFlags', () =>
  jest.requireActual('../../../src/private/featureflags/ReactNativeFeatureFlags'),
);
// A native event attaches to view 7.
jest.mock('../../../../../../node_modules/react-native/Libraries/ReactNative/RendererProxy', () => ({
  ...jest.requireActual('../../../../../../node_modules/react-native/Libraries/ReactNative/RendererProxy'),
  findNodeHandle: () => 7,
}));
// One AnimatedValue class, Loom's, for upstream modules too (as in the materialized tree).
jest.mock('../../../../../../node_modules/react-native/Libraries/Animated/nodes/AnimatedValue', () =>
  jest.requireActual('../nodes/AnimatedValue'),
);
jest.mock('../../../../../../node_modules/react-native/src/private/featureflags/specs/NativeReactNativeFeatureFlags', () => ({
  __esModule: true,
  default: {cxxNativeAnimatedEnabled: () => true, useSharedAnimatedBackend: () => true},
}));

const mockModule = {};
for (const name of [
  'startOperationBatch', 'finishOperationBatch', 'createAnimatedNode', 'updateAnimatedNodeConfig', 'getValue',
  'startListeningToAnimatedNodeValue', 'stopListeningToAnimatedNodeValue', 'connectAnimatedNodes',
  'disconnectAnimatedNodes', 'startAnimatingNode', 'stopAnimation', 'setAnimatedNodeValue', 'setAnimatedNodeOffset',
  'flattenAnimatedNodeOffset', 'extractAnimatedNodeOffset', 'connectAnimatedNodeToView',
  'disconnectAnimatedNodeFromView', 'restoreDefaultValues', 'dropAnimatedNode', 'addAnimatedEventToView',
  'removeAnimatedEventFromView', 'addListener', 'removeListeners',
]) {
  mockModule[name] = jest.fn();
}
// Native's current values, by tag (C++ Animated's `loomGetValueSync`).
const mockNativeValues = new Map();
mockModule.loomGetValueSync = jest.fn(tag => mockNativeValues.get(tag));
jest.mock('../NativeAnimatedTurboModule', () => ({__esModule: true, default: mockModule}));
jest.mock('../NativeAnimatedModule', () => ({__esModule: true, default: mockModule}));

const Animated = require('../AnimatedImplementation').default;
const {AnimatedEvent} = require('../AnimatedEvent');
const NativeAnimatedHelper = require('../../../src/private/animated/NativeAnimatedHelper').default;
const {resolveProps, disposeBindings} = require('../../Renderer/loom/LoomBind');
const {flushConnects} = require('../../Renderer/loom/LoomAnimated');

function flush() {
  NativeAnimatedHelper.API.flushQueue();
}

describe('Animated with the native driver forced', () => {
  beforeEach(() => {
    for (const fn of Object.values(mockModule)) fn.mockClear();
    mockNativeValues.clear();
  });

  it('runs an animation that asks for the JS driver natively', () => {
    expect(NativeAnimatedHelper.isNativeDriverForced()).toBe(true);
    const value = new Animated.Value(0);
    const anim = Animated.timing(value, {toValue: 1, duration: 100, useNativeDriver: false});
    expect(anim._isUsingNativeDriver()).toBe(true);
    anim.start();
    flush();
    expect(mockModule.startAnimatingNode).toHaveBeenCalledTimes(1);
  });

  it('calls a native loop finish callback when native ends the last iteration', () => {
    const value = new Animated.Value(0);
    const done = jest.fn();
    Animated.loop(Animated.timing(value, {toValue: 1, duration: 100, useNativeDriver: false}), {iterations: 3}).start(done);
    flush();
    expect(mockModule.startAnimatingNode).toHaveBeenCalledTimes(1);
    const [, , config, endCallback] = mockModule.startAnimatingNode.mock.calls[0];
    expect(config.iterations).toBe(3);
    expect(done).not.toHaveBeenCalled();
    endCallback({finished: true, value: 1});
    expect(done).toHaveBeenCalledWith(expect.objectContaining({finished: true}));
  });

  it('keeps a JS-driven event a plain function, and a native one an AnimatedEvent', () => {
    const value = new Animated.Value(0);
    const handler = Animated.event([{nativeEvent: {contentOffset: {y: value}}}], {useNativeDriver: false});
    expect(typeof handler).toBe('function');
    handler({nativeEvent: {contentOffset: {y: 42}}});
    expect(value.__getValue()).toBe(42);
    const native = Animated.event([{nativeEvent: {contentOffset: {y: value}}}], {useNativeDriver: true});
    expect(native).toBeInstanceOf(AnimatedEvent);
    expect(native.__isNative).toBe(true);
  });

  it('reads native while a native animation runs, and JavaScript otherwise', () => {
    const value = new Animated.Value(0);
    expect(value.__getValue()).toBe(0);
    expect(mockModule.loomGetValueSync).not.toHaveBeenCalled();

    Animated.timing(value, {toValue: 1, duration: 100, useNativeDriver: false}).start();
    flush();
    mockNativeValues.set(value.__getNativeTag(), 0.25);
    expect(value.__getValue()).toBe(0.25);
    // A derived node reads through its parent.
    expect(value.interpolate({inputRange: [0, 1], outputRange: [0, 100]}).__getValue()).toBe(25);

    // Stopping keeps the value native reached.
    mockNativeValues.set(value.__getNativeTag(), 0.4);
    value.stopAnimation();
    mockModule.loomGetValueSync.mockClear();
    expect(value.__getValue()).toBe(0.4);
    expect(mockModule.loomGetValueSync).not.toHaveBeenCalled();
  });

  it('reads a setValue at once, also mid-animation', () => {
    const value = new Animated.Value(0);
    Animated.timing(value, {toValue: 1, duration: 100, useNativeDriver: false}).start();
    flush();
    mockNativeValues.set(value.__getNativeTag(), 0.3);
    value.setValue(7);
    expect(value.__getValue()).toBe(7);
  });

  it('reads a value native events write from native, after a setValue once native applies it', () => {
    const value = new Animated.Value(0);
    const event = Animated.event([{nativeEvent: {contentOffset: {y: value}}}], {useNativeDriver: true});
    event.__attach({}, 'onScroll');
    expect(value.__loomNativeEvents).toBe(1);
    const tag = value.__getNativeTag();
    mockNativeValues.set(tag, 120);
    expect(value.__getValue()).toBe(120);

    value.setValue(5); // queued for native
    expect(value.__getValue()).toBe(5);
    mockNativeValues.set(tag, 5); // native applied it
    expect(value.__getValue()).toBe(5);
    mockNativeValues.set(tag, 130); // the next event
    expect(value.__getValue()).toBe(130);

    event.__detach({}, 'onScroll');
    expect(value.__loomNativeEvents).toBe(0);
  });

  it('connects a plain host view for native animations, and disconnects it on dispose', () => {
    for (const fn of Object.values(mockModule)) fn.mockClear();
    const value = new Animated.Value(0);
    const view = {nativeTag: 9, type: {id: 1, name: 'RCTView', attrs: {}, process: {}, diffs: {}}, currentProps: {}, container: {containerTag: 1}, placed: true};
    const resolved = resolveProps(view, {style: {opacity: value, transform: [{translateY: value}]}});
    expect(resolved.style.opacity).toBe(0);
    flushConnects();
    Animated.timing(value, {toValue: 1, duration: 100, useNativeDriver: true}).start();
    flush();
    expect(mockModule.connectAnimatedNodeToView).toHaveBeenCalledTimes(1);
    const config = mockModule.createAnimatedNode.mock.calls.map(c => c[1]).find(c => c.type === 'props');
    expect(Object.keys(config.props)).toEqual(['style']);
    const style = mockModule.createAnimatedNode.mock.calls.map(c => c[1]).find(c => c.type === 'style');
    expect(Object.keys(style.style).sort()).toEqual(['opacity', 'transform']);
    disposeBindings(view);
    flush();
    expect(mockModule.disconnectAnimatedNodeFromView).toHaveBeenCalledTimes(1);
  });

  it('resolves values in style and transform, and keeps the node on an identical re-render', () => {
    const value = new Animated.Value(1);
    const scale = value.interpolate({inputRange: [0, 1], outputRange: [2, 4]});
    const view = {nativeTag: 11, type: {id: 1, name: 'RCTView', attrs: {}, process: {}, diffs: {}}, currentProps: {}, container: {containerTag: 1}, placed: true};
    const props = {style: [{opacity: value, transform: [{scale}]}]};
    const resolved = resolveProps(view, props);
    view.currentProps = resolved;
    expect(resolved.style[0].opacity).toBe(1);
    expect(resolved.style[0].transform[0].scale).toBe(4);
    const node = view.loomAnimated.node;
    resolveProps(view, {style: [{opacity: value, transform: [{scale}]}]});
    expect(view.loomAnimated.node).toBe(node);
    disposeBindings(view);
    expect(view.loomAnimated).toBeNull();
  });
});
