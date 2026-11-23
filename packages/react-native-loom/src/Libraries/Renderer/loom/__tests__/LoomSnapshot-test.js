/**
 * First-screen snapshots, JS side: the props digest, the hydration walk/compare, the Adopt op and
 * the render fallback when there is no native tree.
 */
'use strict';

// The renderer's dev path pulls in the inspector; these fixtures are the production shape.
global.__DEV__ = false;

jest.mock('../LoomBuffer', () => ({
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
  writeProps: jest.fn(() => 0),
  writeUpdate: jest.fn(),
  writeOp: jest.fn(),
  writeCreate: jest.fn(),
  writeCreateText: jest.fn(),
  sameProps: () => true,
  hasOps: () => false,
  commit: jest.fn(),
  defineKey: name => name,
  defineType: name => name,
  styleTable: {attrs: {}, process: {}},
}));

jest.mock('../LoomRNContract', () => ({
  createPublicInstance: jest.fn(),
  createPublicTextInstance: jest.fn(),
  createPublicRootInstance: jest.fn(() => null),
  deepFreezeAndThrowOnMutationInDev: () => {},
  ViewConfigRegistry: {get: () => ({validAttributes: {}})},
  insetsDiffer: () => false,
  pointsDiffer: () => false,
  sizesDiffer: () => false,
  matricesDiffer: () => false,
  deepDiffer: () => true,
  processColor: value => value,
  UIManager: {registerEventHandler: jest.fn()},
  RawEventEmitter: {},
  FeatureFlags: {},
  ErrorDialog: {showErrorDialog: () => false},
  dispatchNativeEvent: jest.fn(),
  getNodeFromPublicInstance: jest.fn(),
  getNativeTagFromPublicInstance: jest.fn(),
  getInternalInstanceHandleFromPublicInstance: jest.fn(),
}));

const mockReconciler = {
  injectIntoDevTools: jest.fn(),
  createContainer: jest.fn(() => ({})),
  createHydrationContainer: jest.fn(() => ({})),
  updateContainer: jest.fn(),
  getPublicRootInstance: jest.fn(() => null),
  findHostInstance: jest.fn(),
  createPortal: jest.fn(),
};
jest.mock('react-reconciler', () => jest.fn(() => mockReconciler));

const LoomBuffer = require('../LoomBuffer');
const {digestProps} = require('../LoomSnapshot');
const {hostConfig, createHydratable} = require('../LoomHostConfig');

function mirrorTree(propsHash) {
  // [tag, jsType, nativeType, propsHash, text|null, children]
  return [[2, 'RCTView', 'RCTView', propsHash, null, [[4, 'RCTText', 'RCTText', 0, null, []]]]];
}

describe('LoomSnapshot', () => {
  beforeEach(() => {
    LoomBuffer.writeOp.mockClear();
    LoomBuffer.writeUpdate.mockClear();
  });

  it('digests the same props to the same hash, whatever the style shape', () => {
    expect(digestProps({opacity: 1, style: [{width: 10}, {height: 20}]}))
      .toBe(digestProps({opacity: 1, style: {width: 10, height: 20}}));
    expect(digestProps({onPress: () => {}})).toBe(digestProps({onPress: () => {}}));
    expect(digestProps({children: 'x', a: 1})).toBe(digestProps({a: 1}));
    expect(digestProps({a: 1})).not.toBe(digestProps({a: 2}));
    expect(digestProps({a: 'x'})).not.toBe(digestProps({a: 'y'}));
  });

  it('matches a replayed node only on its element type and props digest', () => {
    const props = {opacity: 1};
    const container = {containerTag: 1, publicInstance: null};
    container.hydratable = createHydratable(mirrorTree(digestProps(props)), container);
    const view = container.hydratable.first;
    expect(view.nativeTag).toBe(2);
    expect(view.hostType).toBe('RCTView');
    expect(hostConfig.canHydrateInstance(view, 'RCTView', props)).toBe(view);
    expect(hostConfig.canHydrateInstance(view, 'RCTView', {opacity: 2})).toBeNull();
    expect(hostConfig.canHydrateInstance(view, 'LoomText', props)).toBeNull();
    expect(hostConfig.getFirstHydratableChildWithinContainer(container)).toBe(view);
    expect(hostConfig.getFirstHydratableChild(view)).toBe(view.firstHydratable);
    expect(hostConfig.getNextHydratableSibling(view)).toBeNull();
    expect(view.firstHydratable.isText).toBe(true);
  });

  it('adopts the instance with exactly one Adopt op on hydrate', () => {
    const props = {opacity: 1};
    const container = {containerTag: 1, publicInstance: null};
    container.hydratable = createHydratable(mirrorTree(digestProps(props)), container);
    const view = container.hydratable.first;
    const handle = {tag: 'fiber'};
    expect(hostConfig.hydrateInstance(view, 'RCTView', props, {}, handle)).toBe(true);
    expect(view.currentProps).toBe(props);
    expect(view.internalInstanceHandle).toBe(handle);
    expect(view.propCount).toBe(1);
    expect(LoomBuffer.writeOp.mock.calls).toEqual([[14, 2, handle]]);
  });

  it('removes the root-level replay nodes when the client-render fallback runs', () => {
    const container = {containerTag: 1, publicInstance: null};
    container.hydratable = createHydratable(mirrorTree(1), container);
    hostConfig.clearContainer(container);
    expect(LoomBuffer.writeOp).toHaveBeenCalledWith(11, 1, 2);
    expect(container.hydratable).toBeNull();
  });

  it('commits a hydrated container through the native counter and stops hydrating', () => {
    const hydrated = jest.fn();
    global.nativeFabricUIManager = {loomSnapshotHydrated: hydrated};
    const container = {containerTag: 7, publicInstance: null, hydratable: createHydratable([], {})};
    hostConfig.commitHydratedContainer(container);
    expect(hydrated).toHaveBeenCalledWith(7);
    expect(container.hydratable).toBeNull();
    delete global.nativeFabricUIManager;
  });

  it('renders without a hydration tree through createContainer', () => {
    const LoomRenderer = require('../LoomRenderer');
    global.nativeFabricUIManager = {};
    mockReconciler.createContainer.mockClear();
    mockReconciler.createHydrationContainer.mockClear();
    LoomRenderer.render({}, 11, undefined, false, undefined);
    expect(mockReconciler.createContainer).toHaveBeenCalledTimes(1);
    expect(mockReconciler.createHydrationContainer).not.toHaveBeenCalled();

    global.nativeFabricUIManager = {
      loomSnapshotReplayed: () => true,
      loomHydrationTree: () => mirrorTree(1),
    };
    LoomRenderer.render({}, 12, undefined, false, undefined);
    expect(mockReconciler.createHydrationContainer).toHaveBeenCalledTimes(1);
    delete global.nativeFabricUIManager;
  });
});
