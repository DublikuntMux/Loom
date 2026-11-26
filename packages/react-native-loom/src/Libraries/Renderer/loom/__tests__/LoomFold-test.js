/**
 * Folded blocks in development: React 19.3's development build asks a dynamic child list (`jsx`) for keys and
 * not a static one (`jsxs`). The holes of a block are a fixed list the fold builds, so it is made by `jsxs`;
 * otherwise every block with two holes would report missing keys the app never had.
 */
'use strict';

global.__DEV__ = false;
global.IS_REACT_ACT_ENVIRONMENT = true;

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
  takeProfile: () => null,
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

const path = require('path');
const React = require('react');
const {act} = require('react');
const {hostConfig} = require('../LoomHostConfig');
const {hooks} = require('../LoomReactVersion');

const repoRoot = path.resolve(__dirname, '../../../../../../..');
const reconcilerPath = path.join(repoRoot, 'node_modules/react-reconciler');
const createReconciler = require(reconcilerPath);

/** Any host method React calls that we do not implement throws with its name. */
function guarded(config) {
  return new Proxy(config, {
    get(target, prop) {
      if (prop in target) {
        return target[prop];
      }
      if (typeof prop !== 'string' || prop === 'then' || prop === 'toJSON') {
        return undefined;
      }
      if (prop.slice(0, 8) === 'supports') {
        return false; // capability flags are read, not called
      }
      return function missingHostMethod() {
        throw new Error('host method not implemented: ' + prop);
      };
    },
  });
}


const Fold = require('../LoomFold');
const real = require('react/jsx-runtime');

describe('folded elements and key validation (development reconciler)', () => {
  let reconciler;
  let root;
  let error;
  function Part() {
    return React.createElement('RCTView', null);
  }
  function render(element) {
    act(() => {
      reconciler.updateContainer(element, root, null, null);
    });
  }
  beforeEach(() => {
    Fold.init('RCTView', real);
    reconciler = createReconciler(guarded({...hostConfig, ...hooks}));
    root = reconciler.createContainer({containerTag: 1, publicInstance: null}, 1, null, false, null, '', () => {}, () => {}, () => {}, () => {});
    error = jest.spyOn(console, 'error');
  });
  afterEach(() => error.mockRestore());

  it('a block with several holes does not ask for keys', () => {
    // A foldable View beside a View holding two components: the components are holes of one block.
    const children = [real.jsx('RCTView', {opacity: 1}), real.jsx('RCTView', {children: [real.jsx(Part, {}), real.jsx(Part, {})]})];
    const element = Fold.fold(real, 'RCTView', {children}, undefined, real.jsxs);
    expect(element.type).toBe('LoomBlock');
    render(element);
    expect(error).not.toHaveBeenCalled();
  });

  it('a plain element the fold passes through keeps the app\'s jsxs: its static children do not ask for keys', () => {
    // A View with two component children and no host child: nothing folds, so the element is made as the app made it.
    const children = [real.jsx(Part, {}), real.jsx(Part, {})];
    const element = Fold.fold(real, 'RCTView', {children}, undefined, real.jsxs);
    expect(element.type).toBe('RCTView');
    render(element);
    expect(error).not.toHaveBeenCalled();
  });

  it('control: the same element made with jsx does ask (this is what the fold did before it was given the call)', () => {
    const children = [real.jsx(Part, {}), real.jsx(Part, {})];
    render(Fold.fold(real, 'RCTView', {children}, undefined, real.jsx));
    expect(error.mock.calls.some(call => /unique "key"/.test(String(call[0]) + String(call[1])))).toBe(true);
  });
});
