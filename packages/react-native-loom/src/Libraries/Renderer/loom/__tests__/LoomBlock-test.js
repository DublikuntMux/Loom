/**
 * Folded blocks (LoomFold.js, LoomBlock.js) under the real reconciler and Loom's renderer: what a block writes
 * on mount and on each kind of update, keyed children inside a block, holes that come and go, refs, events,
 * Suspense and Activity, and the instance handle libraries read. The commit buffer is mocked, so each test reads
 * the operations the block wrote.
 */
'use strict';

global.__DEV__ = false;
global.RN$Bridgeless = true;
global.__fbBatchedBridgeConfig = {remoteModuleConfig: [], localModulesConfig: []};

jest.mock('../LoomBuffer', () => ({
  OP_CREATE: 5, OP_CREATE_TEXT: 6, OP_TEXT: 8, OP_APPEND: 9, OP_INSERT: 10, OP_REMOVE: 11, OP_HIDE: 12, OP_UNHIDE: 13, OP_ADOPT: 14,
  sideIndex: value => value, writeProps: jest.fn(() => 0), writeUpdate: jest.fn(), writeOp: jest.fn(), writeCreate: jest.fn(),
  writeCreateText: jest.fn(), sameProps: (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(key => a[key] === b[key]), hasOps: () => false, commit: jest.fn(), takeProfile: () => null,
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

const {setup} = require('../../../../../tests/helpers/eventsHarness');

const OP_TEXT = 8;
const OP_APPEND = 9;
const OP_INSERT = 10;
const OP_REMOVE = 11;
const OP_HIDE = 12;
const OP_UNHIDE = 13;

/** A harness with the fold ready: `V` builds a folded View, `T` a folded Text, over the same elements the JSX runtime makes. */
function build(flagOn) {
  const h = setup(flagOn === undefined ? true : flagOn);
  const Registry = require('react-native/Libraries/Renderer/shims/ReactNativeViewConfigRegistry');
  Registry.register('RCTText', () => ({uiViewClassName: 'RCTText', validAttributes: {}}));
  Registry.register('RCTVirtualText', () => ({uiViewClassName: 'RCTVirtualText', validAttributes: {}}));
  const real = require('react/jsx-runtime');
  const Fold = require('../LoomFold');
  Fold.init('RCTView', real);
  const Buffer = require('../LoomBuffer');
  const kids = list => (list.length === 1 ? list[0] : list);
  const element = (type, props, list) => Fold.fold(real, type, list.length === 0 ? props : {...props, children: kids(list)}, undefined, list.length > 1 ? real.jsxs : real.jsx);
  Object.assign(h, {
    real,
    Fold,
    Buffer,
    V: (props, ...list) => element('RCTView', props, list),
    T: (props, ...list) => element('LoomText', props, list),
    ops: code => Buffer.writeOp.mock.calls.filter(call => call[0] === code),
    clear() {
      for (const name of ['writeOp', 'writeCreate', 'writeCreateText', 'writeUpdate']) {
        Buffer[name].mockClear();
      }
    },
  });
  return h;
}

describe('a folded block', () => {
  let h;
  beforeEach(() => {
    jest.useFakeTimers();
    h = build();
  });
  afterEach(() => jest.useRealTimers());

  it('is one fiber: a View with a Text and a View inside makes one block element', () => {
    const element = h.V({}, h.T({}, 'hi'), h.V({opacity: 1}));
    expect(element.type).toBe('LoomBlock');
    expect(element.props.node.kids.length).toBe(2);
  });

  it('writes every inner node once on mount, each linked to its parent', () => {
    h.mount(h.V({}, h.T({}, 'hi'), h.V({opacity: 1})));
    const creates = h.Buffer.writeCreate.mock.calls;
    expect(creates.length).toBe(3);
    const [root, text, inner] = creates;
    expect(root[3]).toBe(1); // the surface root
    expect(text[3]).toBe(root[0]);
    expect(inner[3]).toBe(root[0]);
    expect(text[4]).toBe('hi'); // the text view's only child is carried in its CREATE
    expect(h.Buffer.writeCreateText).not.toHaveBeenCalled();
  });

  it('writes only the text of a changed text slot', () => {
    const tree = text => h.V({}, h.T({}, text), h.V({opacity: 1}));
    h.mount(tree('a'));
    const base = h.Buffer.writeCreate.mock.calls[0][0];
    h.clear();
    h.update(tree('b'));
    expect(h.ops(OP_TEXT)).toEqual([[OP_TEXT, base + 4, 'b']]);
    expect(h.Buffer.writeCreate).not.toHaveBeenCalled();
    expect(h.Buffer.writeUpdate).not.toHaveBeenCalled();
  });

  it('writes only the changed props of a prop slot, and nothing when nothing changed', () => {
    const tree = opacity => h.V({}, h.V({opacity}), h.V({opacity: 0.5}));
    h.mount(tree(1));
    const target = h.Buffer.writeCreate.mock.calls[1][0];
    h.clear();
    h.update(tree(1));
    expect(h.Buffer.writeUpdate).not.toHaveBeenCalled();
    expect(h.Buffer.writeOp).not.toHaveBeenCalled();
    h.update(tree(0.25));
    expect(h.Buffer.writeUpdate).toHaveBeenCalledTimes(1);
    const [node, before, after] = h.Buffer.writeUpdate.mock.calls[0];
    expect(node.nativeTag).toBe(target);
    expect(before.opacity).toBe(1);
    expect(after.opacity).toBe(0.25);
  });

  it('replaces the block when the shape changes', () => {
    h.mount(h.V({}, h.V({}), h.V({})));
    h.clear();
    h.update(h.V({}, h.V({}), h.V({}), h.V({})));
    expect(h.Buffer.writeCreate).toHaveBeenCalledTimes(4);
    expect(h.ops(OP_REMOVE).length).toBe(1);
  });

  it('keeps hole components as ordinary fibers and reorders their keyed children inside the block', () => {
    const {React} = h;
    function List({order}) {
      return order.map(name => React.createElement('RCTView', {key: name, name}));
    }
    const tree = order => h.V({}, h.V({}), h.V({}, h.real.jsx(List, {order})));
    h.mount(tree(['a', 'b', 'c']));
    const created = h.Buffer.writeCreate.mock.calls.length;
    expect(created).toBe(3 + 3); // root, static child, the child holding the list, three list items
    const parent = h.Buffer.writeCreate.mock.calls[2][0];
    const items = h.Buffer.writeCreate.mock.calls.slice(3).map(call => call[0]);
    expect(h.Buffer.writeCreate.mock.calls.slice(3).every(call => call[3] === parent)).toBe(true);
    h.clear();
    h.update(tree(['c', 'a', 'b']));
    expect(h.Buffer.writeCreate).not.toHaveBeenCalled();
    const moves = h.ops(OP_INSERT).concat(h.ops(OP_APPEND));
    expect(moves.length).toBeGreaterThan(0);
    expect(moves.every(call => call[1] === parent && items.includes(call[2]))).toBe(true);
  });

  it('adds and removes a hole component\'s children in place', () => {
    const {React} = h;
    function Maybe({show}) {
      return show ? React.createElement('RCTView', {id: 'x'}) : null;
    }
    const tree = show => h.V({}, h.V({}), h.V({}, h.real.jsx(Maybe, {show})));
    h.mount(tree(false));
    const parent = h.Buffer.writeCreate.mock.calls[2][0];
    h.clear();
    h.update(tree(true));
    expect(h.Buffer.writeCreate).toHaveBeenCalledTimes(1);
    expect(h.Buffer.writeCreate.mock.calls[0][3]).toBe(parent);
    const child = h.Buffer.writeCreate.mock.calls[0][0];
    h.clear();
    h.update(tree(false));
    expect(h.ops(OP_REMOVE)).toEqual([[OP_REMOVE, parent, child]]);
  });

  it('puts a hole\'s late child before the static node that follows the hole', () => {
    const {React} = h;
    function Maybe({show}) {
      return show ? React.createElement('RCTView', {id: 'x'}) : null;
    }
    const tree = show => h.V({}, h.V({}, h.real.jsx(Maybe, {show}), h.V({name: 'after'})), h.V({}));
    h.mount(tree(false));
    const after = h.Buffer.writeCreate.mock.calls[2][0];
    const parent = h.Buffer.writeCreate.mock.calls[1][0];
    h.clear();
    h.update(tree(true));
    const child = h.Buffer.writeCreate.mock.calls[0][0];
    expect(h.ops(OP_INSERT)).toEqual([[OP_INSERT, parent, child, after]]);
  });

  it('unmounts: the block leaves the surface root once', () => {
    h.mount(h.V({}, h.V({}), h.V({})));
    const root = h.Buffer.writeCreate.mock.calls[0][0];
    h.clear();
    h.update(null);
    expect(h.ops(OP_REMOVE)).toEqual([[OP_REMOVE, 1, root]]);
  });
});

describe('holes that come after the block exists (host config)', () => {
  let h;
  let config;
  let container;
  let context;
  let block;
  let slots;

  function newView(name) {
    return config.createInstance('RCTView', {name}, container, context, {});
  }
  function newSlot(...children) {
    const slot = config.createInstance('LoomSlot', {}, container, context, {});
    for (const child of children) {
      config.appendInitialChild(slot, child);
    }
    return slot;
  }
  function createBlock(initialHoles) {
    // A View holding a static View, a hole and a hole, and another hole: three holes in two parents.
    const element = h.V({}, h.V({}, h.real.jsx('LoomSlot', {}), h.real.jsx('LoomSlot', {})), h.V({}, h.real.jsx('LoomSlot', {})));
    // The fold turns the three LoomSlot children into holes of one block (they are not Views or Texts).
    block = config.createInstance('LoomBlock', element.props, container, context, {});
    for (let i = 0; i < initialHoles; i++) {
      config.appendInitialChild(block, slots[i]);
    }
    config.appendChildToContainer(container, block);
  }

  beforeEach(() => {
    h = build();
    config = require('../LoomHostConfig').hostConfig;
    container = {containerTag: 1, publicInstance: null};
    context = config.getRootHostContext();
    slots = [newSlot(newView('s0')), newSlot(newView('s1')), newSlot(newView('s2'))];
  });

  it('mounts a hole that arrives after the block was placed, where its index says', () => {
    createBlock(1);
    const created = h.Buffer.writeCreate.mock.calls.length;
    expect(created).toBe(3 + 1); // root, the two inner Views, and the view of the one hole there is
    h.clear();
    config.appendChild(block, slots[1]);
    expect(h.Buffer.writeCreate).toHaveBeenCalledTimes(1);
    const [tag, , , parent] = h.Buffer.writeCreate.mock.calls[0];
    expect(tag).toBe(slots[1].children[0].nativeTag);
    expect(parent).toBe(block.nativeTag + 2); // the static View, the parent of holes 0 and 1
  });

  it('inserts a hole before another and moves the later ones to the places their indices describe', () => {
    createBlock(2);
    h.clear();
    const inserted = newSlot(newView('new'));
    config.insertBefore(block, inserted, slots[0]);
    const created = h.Buffer.writeCreate.mock.calls.map(call => call[0]);
    expect(created).toEqual([inserted.children[0].nativeTag]);
    // The old holes 0 and 1 are holes 1 and 2 now: hole 2 sits under the other View.
    const removed = h.ops(OP_REMOVE).map(call => call[2]);
    expect(removed).toEqual(expect.arrayContaining([slots[0].children[0].nativeTag, slots[1].children[0].nativeTag]));
    expect(slots[1].parentTag).toBe(block.nativeTag + 2 * 4);
  });

  it('removes a hole: its children leave the screen and later holes shift back', () => {
    createBlock(3);
    h.clear();
    config.removeChild(block, slots[0]);
    expect(h.ops(OP_REMOVE).map(call => call[2])).toContain(slots[0].children[0].nativeTag);
    expect(slots[1].hole.hole).toBe(0);
    expect(slots[2].hole.hole).toBe(1);
  });

  it('never throws in the mutation phase, even for a hole the description does not have', () => {
    createBlock(3);
    const extra = newSlot(newView('extra'));
    expect(() => config.appendChild(block, extra)).not.toThrow();
    expect(() => config.insertBefore(block, newSlot(), slots[0])).not.toThrow();
    expect(() => config.removeChild(block, extra)).not.toThrow();
  });

  it('keeps holes that mount before the block is placed with the block', () => {
    createBlock(0);
    expect(h.Buffer.writeCreate.mock.calls.length).toBe(3);
    config.appendChild(block, slots[0]);
    expect(h.Buffer.writeCreate).toHaveBeenCalledTimes(4);
  });
});

describe('signals and folding: the block owns the bindings', () => {
  let h;
  let signals;
  const textOf = signal => h.real.jsx('LoomSignalText', {signal});
  const lastUpdate = () => h.Buffer.writeUpdate.mock.calls[h.Buffer.writeUpdate.mock.calls.length - 1];
  beforeEach(() => {
    jest.useFakeTimers();
    h = build();
    signals = require('../LoomSignals');
  });
  afterEach(() => jest.useRealTimers());

  it('folds an element with a signal prop with its siblings, and the binding updates that node with no render', () => {
    const fade = signals.signal(1);
    const element = h.V({}, h.V({style: {opacity: fade}}), h.V({name: 'plain'}));
    expect(element.type).toBe('LoomBlock');
    expect(element.props.holes).toBeUndefined(); // nothing is left unfolded
    h.mount(element);
    const created = h.Buffer.writeCreate.mock.calls.map(call => call[0]);
    h.clear();
    fade.value = 0.25;
    expect(h.Buffer.writeUpdate).toHaveBeenCalledTimes(1);
    expect(h.Buffer.writeUpdate.mock.calls[0][0].nativeTag).toBe(created[1]); // the bound child, not the root
    expect(h.Buffer.writeUpdate.mock.calls[0][2].style.opacity).toBe(0.25);
  });

  it('binds a signal in a style layer, a nested transform and a direct prop', () => {
    const scale = signals.signal(1);
    const direct = signals.signal(1);
    const layered = h.V({}, h.V({style: [{width: 1}, {transform: [{scale}]}]}), h.V({opacity: direct}));
    expect(layered.type).toBe('LoomBlock');
    expect(layered.props.holes).toBeUndefined();
    h.mount(layered);
    h.clear();
    scale.value = 2;
    expect(lastUpdate()[2].style[1].transform[0].scale).toBe(2);
    direct.value = 0.5;
    expect(lastUpdate()[2].opacity).toBe(0.5);
  });

  it('binds a bound root node too', () => {
    const fade = signals.signal(1);
    const element = h.V({opacity: fade}, h.V({}), h.V({}));
    h.mount(element);
    const rootTag = h.Buffer.writeCreate.mock.calls[0][0];
    h.clear();
    fade.value = 0.5;
    expect(lastUpdate()[0].nativeTag).toBe(rootTag);
    expect(lastUpdate()[2].opacity).toBe(0.5);
  });

  it('shows a signal text child and updates its raw text with one text op', () => {
    const count = signals.signal(3);
    const element = h.V({}, h.T({}, textOf(count)), h.V({}));
    expect(element.type).toBe('LoomBlock');
    expect(element.props.holes).toBeUndefined();
    h.mount(element);
    // The text view's only child is its inline text: the CREATE carries '3'.
    expect(h.Buffer.writeCreate.mock.calls[1][4]).toBe('3');
    const textTag = h.Buffer.writeCreate.mock.calls[1][0] + 2;
    h.clear();
    count.value = 4;
    expect(h.ops(OP_TEXT)).toEqual([[OP_TEXT, textTag, '4']]);
  });

  it('shows a signal text among strings in a Text', () => {
    const name = signals.signal('Ada');
    const element = h.V({}, h.T({}, 'Hello ', textOf(name), '!'), h.V({}));
    h.mount(element);
    const created = h.Buffer.writeCreateText.mock.calls.map(call => call[1]);
    expect(created).toEqual(['Hello ', 'Ada', '!']);
    h.clear();
    name.value = 'Grace';
    expect(h.ops(OP_TEXT).map(call => call[2])).toEqual(['Grace']);
  });

  it('binds natively when the signal asks for it: the raw text tag goes to the native table', () => {
    h.ui.loomSignalSet = jest.fn();
    h.ui.loomSignalBind = jest.fn();
    h.ui.loomSignalUnbind = jest.fn();
    const count = signals.signal(3, {native: true});
    h.mount(h.V({}, h.T({}, textOf(count)), h.V({})));
    const textTag = h.Buffer.writeCreate.mock.calls[1][0] + 2;
    expect(h.ui.loomSignalBind).toHaveBeenCalledWith(expect.anything(), textTag, 'text', count.signalId);
    h.update(null);
    expect(h.ui.loomSignalUnbind).toHaveBeenCalledWith(expect.anything(), textTag);
  });

  it('keeps events and refs working on a bound view', () => {
    const fade = signals.signal(1);
    const ref = h.React.createRef();
    const press = jest.fn();
    h.mount(h.V({}, h.V({ref, onTouchStart: press, opacity: fade}), h.V({})));
    expect(ref.current).not.toBeNull();
    h.touch('topTouchStart', ref);
    expect(press).toHaveBeenCalledTimes(1);
    h.clear();
    fade.value = 0.2;
    expect(lastUpdate()[2].opacity).toBe(0.2);
    expect(ref.current).not.toBeNull();
  });

  it('keeps the committed props of a bound node current for libraries and for the next render', () => {
    const fade = signals.signal(1);
    const ref = h.React.createRef();
    h.mount(h.V({}, h.V({ref, opacity: fade, name: 'a'}), h.V({})));
    fade.value = 0.5;
    const handle = require('react-native/react-private-interface').getInternalInstanceHandleFromPublicInstance(ref.current);
    expect(handle.stateNode.currentProps.opacity).toBe(0.5);
    h.clear();
    h.update(h.V({}, h.V({ref, opacity: fade, name: 'b'}), h.V({})));
    expect(h.Buffer.writeUpdate).toHaveBeenCalledTimes(1); // only the name changed: the bound value is not written again
    expect(lastUpdate()[2]).toMatchObject({opacity: 0.5, name: 'b'});
  });

  describe('lifecycle', () => {
    const count = () => signals.observerCount;

    it('subscribes on mount and disposes on unmount', () => {
      const fade = signals.signal(1);
      const name = signals.signal('a');
      h.mount(h.V({}, h.V({opacity: fade}), h.T({}, textOf(name))));
      expect(count()(fade)).toBe(1);
      expect(count()(name)).toBe(1);
      h.update(null);
      expect(count()(fade)).toBe(0);
      expect(count()(name)).toBe(0);
      h.clear();
      fade.value = 0;
      name.value = 'b';
      expect(h.Buffer.writeUpdate).not.toHaveBeenCalled();
      expect(h.ops(OP_TEXT)).toEqual([]);
    });

    it('re-points a prop binding when the slot gets a different signal, and writes the new value once', () => {
      const first = signals.signal(1);
      const second = signals.signal(0.5);
      const tree = signal => h.V({}, h.V({opacity: signal}), h.V({}));
      h.mount(tree(first));
      h.clear();
      h.update(tree(second));
      expect(count()(first)).toBe(0);
      expect(count()(second)).toBe(1);
      expect(h.Buffer.writeUpdate).toHaveBeenCalledTimes(1);
      expect(lastUpdate()[2].opacity).toBe(0.5);
      h.clear();
      first.value = 0.9; // the old signal no longer reaches the view
      expect(h.Buffer.writeUpdate).not.toHaveBeenCalled();
      second.value = 0.1;
      expect(lastUpdate()[2].opacity).toBe(0.1);
    });

    it('does not rebind or write when a render passes the same signal', () => {
      const fade = signals.signal(1);
      const tree = name => h.V({}, h.V({opacity: fade, name}), h.V({}));
      h.mount(tree('a'));
      h.update(tree('a'));
      h.update(tree('b'));
      expect(count()(fade)).toBe(1);
    });

    it('drops the binding when a prop stops being a signal', () => {
      const fade = signals.signal(1);
      const tree = value => h.V({}, h.V({opacity: value}), h.V({}));
      h.mount(tree(fade));
      expect(count()(fade)).toBe(1);
      h.update(tree(0.3)); // a different shape (the key marks the signal): the block is replaced
      expect(count()(fade)).toBe(0);
    });

    it('re-points a text binding and disposes the old one', () => {
      const first = signals.signal('a');
      const second = signals.signal('b');
      const tree = signal => h.V({}, h.T({}, 'x', textOf(signal)), h.V({}));
      h.mount(tree(first));
      h.clear();
      h.update(tree(second));
      expect(count()(first)).toBe(0);
      expect(count()(second)).toBe(1);
      expect(h.ops(OP_TEXT).map(call => call[2])).toEqual(['b']);
      h.clear();
      first.value = 'z';
      expect(h.ops(OP_TEXT)).toEqual([]);
      second.value = 'c';
      expect(h.ops(OP_TEXT).map(call => call[2])).toEqual(['c']);
    });

    it('keeps the binding while an Activity hides and shows the block, and drops it on unmount', () => {
      const {React} = h;
      const fade = signals.signal(1);
      const tree = mode => React.createElement(React.Activity, {mode}, h.V({}, h.V({opacity: fade}), h.V({})));
      h.mount(tree('visible'));
      h.update(tree('hidden'));
      expect(count()(fade)).toBe(1);
      h.clear();
      fade.value = 0.4; // written while hidden: the node holds it when the block shows again
      expect(lastUpdate()[2].opacity).toBe(0.4);
      h.update(tree('visible'));
      expect(count()(fade)).toBe(1);
      fade.value = 0.3;
      expect(lastUpdate()[2].opacity).toBe(0.3);
      h.update(null);
      expect(count()(fade)).toBe(0);
    });

    it('drops the bindings of a block that a hole component\'s parent removes', () => {
      const fade = signals.signal(1);
      function Panel() {
        return h.V({}, h.V({opacity: fade}), h.V({}));
      }
      h.mount(h.V({}, h.V({}), h.V({}, h.real.jsx(Panel, {}))));
      expect(count()(fade)).toBe(1);
      h.update(h.V({}, h.V({}), h.V({})));
      expect(count()(fade)).toBe(0);
    });
  });
});

describe('what a block does with children it cannot own', () => {
  let h;
  beforeEach(() => {
    jest.useFakeTimers();
    h = build();
  });
  afterEach(() => jest.useRealTimers());

  it('makes an array child one keyed hole, and keyed items reorder inside it', () => {
    const {React} = h;
    const item = key => React.createElement('RCTView', {key, name: key});
    const tree = keys => h.Fold.fold(h.real, 'RCTView', {children: [h.V({}), h.Fold.fold(h.real, 'RCTView', {children: keys.map(item)}, undefined, h.real.jsx)]}, undefined, h.real.jsxs);
    const first = tree(['a', 'b', 'c']);
    expect(first.type).toBe('LoomBlock');
    expect(first.props.holes.length).toBe(1);
    h.mount(first);
    const made = h.Buffer.writeCreate.mock.calls.length;
    expect(made).toBe(3 + 3); // the block's three nodes plus the three items
    h.clear();
    h.update(tree(['c', 'a', 'b', 'd']));
    expect(h.Buffer.writeCreate).toHaveBeenCalledTimes(1); // only `d` is new: the others moved, none remounted
    expect(first.props.node).toBe(tree(['a']).props.node); // the shape does not depend on the list length
  });

  it('does not change the shape when a dynamic list changes length', () => {
    const {React} = h;
    const blockOf = n => h.Fold.fold(h.real, 'RCTView', {children: [h.V({}), Array.from({length: n}, (_, i) => React.createElement('RCTView', {key: i}))]}, undefined, h.real.jsxs);
    expect(blockOf(1).key).toBe(blockOf(4).key);
  });

  it('flattens a static fragment into the block', () => {
    const {real} = h;
    const fragment = real.jsxs(real.Fragment, {children: [h.V({name: 'a'}), h.V({name: 'b'})]});
    const element = h.Fold.fold(real, 'RCTView', {children: [h.V({}), fragment]}, undefined, real.jsxs);
    expect(element.type).toBe('LoomBlock');
    expect(element.props.holes).toBeUndefined();
    expect(element.props.node.kids.length).toBe(3);
    h.mount(element);
    expect(h.Buffer.writeCreate).toHaveBeenCalledTimes(4);
  });

  it('makes a keyed fragment and a dynamic fragment holes', () => {
    const {real, React} = h;
    const keyed = real.jsxs(real.Fragment, {children: [h.V({}), h.V({})]}, 'k');
    const dynamic = real.jsx(real.Fragment, {children: [React.createElement('RCTView', {key: 1})]});
    h.Fold.noteDynamicList(dynamic);
    const element = h.Fold.fold(real, 'RCTView', {children: [h.V({}), keyed, dynamic]}, undefined, real.jsxs);
    expect(element.type).toBe('LoomBlock');
    expect(element.props.holes.length).toBe(2);
    h.mount(element);
  });

  it('makes a component inside a Text a hole that holds the text host context', () => {
    const {React} = h;
    const warn = jest.spyOn(console, 'error').mockImplementation(() => {});
    function Label() {
      return 'inner'; // a string rendered by a component inside a Text
    }
    const element = h.V({}, h.T({}, 'a ', h.real.jsx(Label, {})), h.V({}));
    expect(element.type).toBe('LoomBlock');
    expect(element.props.holes.length).toBe(1);
    expect(element.props.holes[0].type).toBe('LoomTextSlot');
    h.mount(element);
    expect(h.Buffer.writeCreateText.mock.calls.map(call => call[1])).toEqual(['a ', 'inner']);
    expect(warn).not.toHaveBeenCalled(); // no "Text strings must be rendered within a <Text>"
    warn.mockRestore();
    void React;
  });

  it('makes a portal and a lazy component holes', () => {
    const {React} = h;
    const lazy = React.lazy(() => new Promise(() => {}));
    const element = h.V({}, h.V({}), h.V({}, React.createElement(lazy)));
    expect(element.type).toBe('LoomBlock');
    expect(element.props.holes.length).toBe(1);
    h.mount(element);
  });

  it('refuses only a string directly inside a View', () => {
    const element = h.V({}, h.V({}, 'oops'), h.V({}));
    // The inner View is the one refused: it stays an ordinary host element, a hole of the block around it.
    expect(element.type).toBe('LoomBlock');
    expect(element.props.holes.length).toBe(1);
  });
});

describe('refs on folded nodes', () => {
  let h;
  beforeEach(() => {
    jest.useFakeTimers();
    h = build();
  });
  afterEach(() => jest.useRealTimers());

  it('attaches a ref object and a callback on mount and detaches them on unmount', () => {
    const object = h.React.createRef();
    const callback = jest.fn();
    h.mount(h.V({}, h.V({ref: object}), h.V({ref: callback})));
    expect(object.current).not.toBeNull();
    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback.mock.calls[0][0]).not.toBeNull();
    h.update(null);
    expect(object.current).toBeNull();
    expect(callback).toHaveBeenLastCalledWith(null);
  });

  it('detaches the old ref and attaches the new one when the ref changes', () => {
    const first = h.React.createRef();
    const second = h.React.createRef();
    const tree = ref => h.V({}, h.V({ref}), h.V({}));
    h.mount(tree(first));
    const node = first.current;
    h.update(tree(second));
    expect(first.current).toBeNull();
    expect(second.current).toBe(node);
  });

  it('runs a callback ref\'s cleanup instead of calling it with null', () => {
    const cleanup = jest.fn();
    const callback = jest.fn(() => cleanup);
    h.mount(h.V({}, h.V({ref: callback}), h.V({})));
    h.update(null);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('gives the root node of a block its ref too', () => {
    const root = h.React.createRef();
    h.mount(h.V({ref: root}, h.V({}), h.V({})));
    expect(root.current).not.toBeNull();
  });
});

describe.each([['on', true], ['off', false]])('events on folded nodes with enableNativeEventTargetEventDispatching %s', (_name, flagOn) => {
  let h;
  beforeEach(() => {
    jest.useFakeTimers();
    h = build(flagOn);
  });
  afterEach(() => jest.useRealTimers());

  it('delivers capture from the outer node down, then bubble from the target up, through a block', () => {
    const log = [];
    const inner = h.React.createRef();
    const mark = name => () => log.push(name);
    h.mount(
      h.V(
        {onTouchStartCapture: mark('outer capture'), onTouchStart: mark('outer bubble')},
        h.V({ref: inner, onTouchStartCapture: mark('inner capture'), onTouchStart: mark('inner bubble')}),
        h.V({}),
      ),
    );
    h.touch('topTouchStart', inner);
    expect(log).toEqual(['outer capture', 'inner capture', 'inner bubble', 'outer bubble']);
  });

  it('reaches a handler on an ancestor when the touch lands on a node without one', () => {
    const log = [];
    const plain = h.React.createRef();
    h.mount(h.V({onTouchStart: () => log.push('outer')}, h.V({ref: plain}), h.V({})));
    h.touch('topTouchStart', plain);
    expect(log).toEqual(['outer']);
  });

  it('bubbles from a block through the host and components above it', () => {
    const log = [];
    const inner = h.React.createRef();
    function Wrapper({children}) {
      return h.React.createElement('RCTView', {onTouchStart: () => log.push('above')}, children);
    }
    h.mount(h.React.createElement(Wrapper, null, h.V({onTouchStart: () => log.push('block')}, h.V({ref: inner}), h.V({}))));
    h.touch('topTouchStart', inner);
    expect(log).toEqual(['block', 'above']);
  });

  it('stops bubbling at stopPropagation', () => {
    const log = [];
    const inner = h.React.createRef();
    h.mount(
      h.V(
        {onTouchStart: () => log.push('outer')},
        h.V({
          ref: inner,
          onTouchStart: event => {
            log.push('inner');
            event.stopPropagation();
          },
        }),
        h.V({}),
      ),
    );
    h.touch('topTouchStart', inner);
    expect(log).toEqual(['inner']);
  });

  it('calls a direct event on its target only', () => {
    const inner = h.React.createRef();
    const onLayout = jest.fn();
    const outerLayout = jest.fn();
    h.mount(h.V({onLayout: outerLayout}, h.V({ref: inner, onLayout}), h.V({})));
    const handle = require('react-native/react-private-interface').getInternalInstanceHandleFromPublicInstance(inner.current);
    h.act(() => {
      h.ui.handler(handle, 'topLayout', {layout: {x: 0, y: 0, width: 5, height: 6}}, 0);
    });
    expect(onLayout).toHaveBeenCalledTimes(1);
    expect(outerLayout).not.toHaveBeenCalled();
  });

  it('negotiates the responder: the deepest start-should-set node is granted and released', () => {
    const log = [];
    const inner = h.React.createRef();
    h.mount(
      h.V(
        {onStartShouldSetResponder: () => (log.push('outer should set'), false)},
        h.V({
          ref: inner,
          onStartShouldSetResponder: () => (log.push('inner should set'), true),
          onResponderGrant: () => log.push('grant'),
          onResponderRelease: () => log.push('release'),
        }),
        h.V({}),
      ),
    );
    h.touch('topTouchStart', inner);
    expect(log).toEqual(['inner should set', 'grant']);
    h.touch('topTouchEnd', inner);
    expect(log).toEqual(['inner should set', 'grant', 'release']);
  });

  it('lets an outer node steal the responder with a capture should-set', () => {
    const log = [];
    const inner = h.React.createRef();
    h.mount(
      h.V(
        {onStartShouldSetResponderCapture: () => (log.push('outer capture'), true), onResponderGrant: () => log.push('outer grant')},
        h.V({ref: inner, onStartShouldSetResponder: () => true, onResponderGrant: () => log.push('inner grant')}),
        h.V({}),
      ),
    );
    h.touch('topTouchStart', inner);
    expect(log).toEqual(['outer capture', 'outer grant']);
  });

  it('reads the committed handlers after an update', () => {
    const log = [];
    const inner = h.React.createRef();
    const tree = name => h.V({}, h.V({ref: inner, onTouchStart: () => log.push(name)}), h.V({}));
    h.mount(tree('first'));
    h.update(tree('second'));
    h.touch('topTouchStart', inner);
    expect(log).toEqual(['second']);
  });
});

describe('Suspense and Activity inside a block', () => {
  let h;
  beforeEach(() => {
    jest.useFakeTimers();
    h = build();
  });
  afterEach(() => jest.useRealTimers());

  it('hides and shows the host nodes of a hole that sits in an Activity', () => {
    const {React} = h;
    const tree = mode => h.V({}, h.V({}), h.V({}, h.real.jsx(React.Activity, {mode, children: React.createElement('RCTView', {name: 'held'})})));
    h.mount(tree('visible'));
    const held = h.Buffer.writeCreate.mock.calls[3][0];
    h.clear();
    h.update(tree('hidden'));
    expect(new Set(h.ops(OP_HIDE).map(call => call[1]))).toEqual(new Set([held]));
    h.clear();
    h.update(tree('visible'));
    expect(new Set(h.ops(OP_UNHIDE).map(call => call[1]))).toEqual(new Set([held]));
    expect(h.Buffer.writeCreate).not.toHaveBeenCalled();
  });

  it('hides a whole block that an Activity holds by hiding its root', () => {
    const {React} = h;
    const tree = mode => React.createElement(React.Activity, {mode}, h.V({}, h.V({}), h.V({})));
    h.mount(tree('visible'));
    const root = h.Buffer.writeCreate.mock.calls[0][0];
    h.clear();
    h.update(tree('hidden'));
    expect(new Set(h.ops(OP_HIDE).map(call => call[1]))).toEqual(new Set([root]));
    h.update(tree('visible'));
    expect(new Set(h.ops(OP_UNHIDE).map(call => call[1]))).toEqual(new Set([root]));
  });

  it('mounts what a hole\'s Suspense boundary resolves to, inside the block', async () => {
    const {React} = h;
    let resolve;
    const promise = new Promise(done => {
      resolve = done;
    });
    let ready = false;
    function Slow() {
      if (!ready) {
        throw promise;
      }
      return React.createElement('RCTView', {name: 'ready'});
    }
    const tree = () =>
      h.V(
        {},
        h.V({}),
        h.V({}, h.real.jsx(React.Suspense, {fallback: h.V({name: 'fallback'}, h.V({}), h.V({})), children: h.real.jsx(Slow, {})})),
      );
    h.mount(tree());
    const fallbackCreated = h.Buffer.writeCreate.mock.calls.length;
    expect(fallbackCreated).toBeGreaterThanOrEqual(5);
    ready = true;
    h.clear();
    await h.act(async () => {
      resolve();
      await promise;
    });
    // The resolved content is created inside the block's hole.
    expect(h.Buffer.writeCreate.mock.calls.some(call => call[1] === 'RCTView')).toBe(true);
  });
});

describe('the handle libraries read', () => {
  let h;
  let PrivateInterface;
  beforeEach(() => {
    h = build();
    PrivateInterface = require('react-native/react-private-interface');
  });

  it('gives an inner node a public instance with its native tag, and the same one every time', () => {
    const ref = h.React.createRef();
    h.mount(h.V({}, h.V({ref}), h.V({})));
    const tag = h.Buffer.writeCreate.mock.calls[1][0];
    expect(PrivateInterface.getNativeTagFromPublicInstance(ref.current)).toBe(tag);
    const handle = PrivateInterface.getInternalInstanceHandleFromPublicInstance(ref.current);
    expect(handle.stateNode.canonical.nativeTag).toBe(tag);
    expect(handle.stateNode.canonical.publicInstance).toBe(ref.current);
  });

  it('is shaped like a host-component fiber for the code that walks it', () => {
    const ref = h.React.createRef();
    const root = h.React.createRef();
    h.mount(h.V({ref: root}, h.V({ref}), h.V({})));
    const handle = PrivateInterface.getInternalInstanceHandleFromPublicInstance(ref.current);
    const rootHandle = PrivateInterface.getInternalInstanceHandleFromPublicInstance(root.current);
    expect(handle.tag).toBe(5);
    expect(handle.return).toBe(rootHandle);
    expect(handle.stateNode).toBe(handle);
    expect(Object.keys(handle.currentProps)).toEqual(['ref']);
  });

  it('answers findNodeHandle for a folded node', () => {
    const Renderer = require('../LoomRenderer');
    const ref = h.React.createRef();
    h.mount(h.V({}, h.V({ref}), h.V({})));
    expect(Renderer.findNodeHandle(ref.current)).toBe(h.Buffer.writeCreate.mock.calls[1][0]);
  });

  it('gives the node object (`canonical.node`) the UI manager measures', () => {
    const ref = h.React.createRef();
    h.mount(h.V({}, h.V({ref}), h.V({})));
    const handle = PrivateInterface.getInternalInstanceHandleFromPublicInstance(ref.current);
    const node = PrivateInterface.getNodeFromPublicInstance(ref.current);
    expect(node).toBe(handle.stateNode.node);
    expect(node.tag).toBe(h.Buffer.writeCreate.mock.calls[1][0]);
    expect(node.handle).toBe(handle);
  });

  it('reads the committed props of an inner node after an update', () => {
    const ref = h.React.createRef();
    const tree = opacity => h.V({}, h.V({ref, opacity}), h.V({}));
    h.mount(tree(1));
    h.update(tree(0.5));
    const handle = PrivateInterface.getInternalInstanceHandleFromPublicInstance(ref.current);
    expect(handle.stateNode.currentProps.opacity).toBe(0.5);
  });
});
