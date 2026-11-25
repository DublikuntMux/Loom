/**
 * Hydration mismatch detection in a production build. React's production reconciler reports a mismatch as
 * `Minified React error #418` / `#423` / `#425`, so the renderer cannot (and does not) read error text: the
 * host config reports a mismatch when React gives up on a replayed region (`clearContainer` for the root,
 * `clearSuspenseBoundary` for a boundary), once per root, and reports a hydration only when the root and its
 * boundaries are all adopted. These tests run `react` and `react-reconciler` with NODE_ENV=production.
 */
'use strict';

global.__DEV__ = false;

jest.mock('../LoomBuffer', () => ({
  OP_CREATE: 5, OP_CREATE_TEXT: 6, OP_TEXT: 8, OP_APPEND: 9, OP_INSERT: 10, OP_REMOVE: 11, OP_HIDE: 12, OP_UNHIDE: 13, OP_ADOPT: 14,
  sideIndex: value => value, writeProps: jest.fn(() => 0), writeUpdate: jest.fn(), writeOp: jest.fn(), writeCreate: jest.fn(),
  writeCreateText: jest.fn(), sameProps: () => true, hasOps: () => false, commit: jest.fn(), takeProfile: () => null,
  defineKey: name => name, defineType: name => name, styleTable: {attrs: {}, process: {}},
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

const {installFakeUIManager, node, text} = require('../../../../../tests/helpers/fakeUIManager');

const settle = () => new Promise(resolve => setTimeout(resolve, 30));

/** Renders `build(React)` over the replay `tree` with the production builds of React and the reconciler. */
async function hydrate(tree, build) {
  const previousEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  let fake;
  const recoverable = [];
  try {
    fake = installFakeUIManager({tree});
    let React;
    let Renderer;
    jest.isolateModules(() => {
      React = require('react');
      Renderer = require('../LoomRenderer');
    });
    Renderer.render(build(React), 1, null, true, {onRecoverableError: error => recoverable.push(error)});
    await settle();
    await settle();
  } finally {
    process.env.NODE_ENV = previousEnv;
  }
  return {calls: fake.calls, recoverable, uninstall: fake.uninstall};
}

describe('hydration mismatch detection (production reconciler)', () => {
  let result;
  afterEach(() => result && result.uninstall());

  it('runs the production build, where React errors carry no message text', async () => {
    // A text that differs from the replay: the failure React reports is a minified error code.
    result = await hydrate([node(2, 'RCTView', [node(4, 'RCTText', [text(6, 'hello')])])], React =>
      React.createElement('RCTView', null, React.createElement('RCTText', null, 'goodbye')),
    );
    expect(result.recoverable.length).toBeGreaterThan(0);
    for (const error of result.recoverable) {
      expect(error.message).toMatch(/^Minified React error #\d+/);
    }
  });

  it('reports a text mismatch once and does not report a hydration', async () => {
    result = await hydrate([node(2, 'RCTView', [node(4, 'RCTText', [text(6, 'hello')])])], React =>
      React.createElement('RCTView', null, React.createElement('RCTText', null, 'goodbye')),
    );
    expect(result.calls.mismatch).toEqual([[1, 1]]);
    expect(result.calls.hydrated).toEqual([]);
  });

  it('reports an element mismatch (a different host type) once', async () => {
    result = await hydrate([node(2, 'RCTView', [node(4, 'RCTText', [text(6, 'hello')])])], React =>
      React.createElement('RCTView', null, React.createElement('RCTView', null)),
    );
    expect(result.calls.mismatch).toEqual([[1, 1]]);
    expect(result.calls.hydrated).toEqual([]);
  });

  it('does not report replayed nodes React never asked for (they are dropped as stale mirror)', async () => {
    result = await hydrate([node(2, 'RCTView', [node(4, 'RCTText', [text(6, 'hello')]), node(8, 'RCTView')])], React =>
      React.createElement('RCTView', null, React.createElement('RCTText', null, 'hello')),
    );
    expect(result.calls.mismatch).toEqual([]);
    expect(result.calls.hydrated).toEqual([1]);
  });

  it('reports a hydration and no mismatch when the replay matches', async () => {
    result = await hydrate([node(2, 'RCTView', [node(4, 'RCTText', [text(6, 'hello')])])], React =>
      React.createElement('RCTView', null, React.createElement('RCTText', null, 'hello')),
    );
    expect(result.recoverable).toEqual([]);
    expect(result.calls.mismatch).toEqual([]);
    expect(result.calls.hydrated).toEqual([1]);
  });

  it('reports nothing for a root that was never replayed', async () => {
    result = await hydrate(null, React =>
      React.createElement('RCTView', null, React.createElement('RCTText', null, 'hello')),
    );
    expect(result.calls.mismatch).toEqual([]);
    expect(result.calls.hydrated).toEqual([]);
  });

  it('reports a mismatch inside a Suspense boundary after the container has hydrated, and no hydration', async () => {
    // The boundary's content is the second child: [open] on its first node, [close] on its last.
    const tree = [
      node(2, 'RCTView', [node(4, 'RCTText', [text(6, 'head')]), node(8, 'RCTView', [], {open: 1, close: 1})]),
    ];
    result = await hydrate(tree, React =>
      React.createElement(
        'RCTView',
        null,
        React.createElement('RCTText', null, 'head'),
        React.createElement(React.Suspense, {fallback: null}, React.createElement('RCTText', null, 'other')),
      ),
    );
    expect(result.calls.mismatch).toEqual([[1, 1]]);
    expect(result.calls.hydrated).toEqual([]);
  });

  it('reports a hydration once the root and its Suspense boundary are adopted', async () => {
    const tree = [
      node(2, 'RCTView', [node(4, 'RCTText', [text(6, 'head')]), node(8, 'RCTText', [text(10, 'body')], {open: 1, close: 1})]),
    ];
    result = await hydrate(tree, React =>
      React.createElement(
        'RCTView',
        null,
        React.createElement('RCTText', null, 'head'),
        React.createElement(React.Suspense, {fallback: null}, React.createElement('RCTText', null, 'body')),
      ),
    );
    expect(result.recoverable).toEqual([]);
    expect(result.calls.mismatch).toEqual([]);
    expect(result.calls.hydrated).toEqual([1]);
  });
});
