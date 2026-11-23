/**
 * The signal bindings against a fake commit buffer: one update per write, a text child as one
 * `OP_TEXT`, native mode skipping the buffer, and disposal on unmount.
 */
'use strict';

jest.mock('../LoomRNContract', () => ({
  // A deterministic stand-in for the real colour processing.
  processColor: value => (typeof value === 'string' ? 0x00ff00 : value),
}));

jest.mock('../LoomBuffer', () => ({
  OP_TEXT: 8,
  sideIndex: value => value,
  writeUpdate: jest.fn(),
  writeOp: jest.fn(),
  hasOps: () => false,
  commit: jest.fn(),
}));

jest.mock('../LoomTypes', () => {
  let nextTag = 2;
  function Instance(tag, type, props, handle, container) {
    this.nativeTag = tag;
    this.type = type;
    this.currentProps = props;
    this.propCount = 0;
    this.internalInstanceHandle = handle;
    this.container = container;
    this.children = null;
    this.placed = false;
    this.hidden = false;
    this.publicInstance = null;
  }
  function TextInstance(tag, text, handle, container) {
    this.nativeTag = tag;
    this.text = text;
    this.type = undefined;
    this.container = container;
    this.placed = false;
    this.publicInstance = null;
  }
  return {
    allocateTags(count) {
      const first = nextTag;
      nextTag += 2 * count;
      return first;
    },
    getType(name) {
      return {id: 1, name, attrs: {opacity: 1, backgroundColor: 2}, process: null, diffs: null, viewConfig: {}};
    },
    Instance,
    TextInstance,
  };
});

const nativeSet = jest.fn();
const nativeBind = jest.fn();
const nativeUnbind = jest.fn();

beforeAll(() => {
  // The binding module reads the capabilities once; one global for the whole file, cleared per test.
  global.nativeFabricUIManager = {
    loomSignalSet: nativeSet,
    loomSignalBind: nativeBind,
    loomSignalUnbind: nativeUnbind,
    loomSignalKeys: ['backgroundColor', 'opacity'],
  };
});

afterAll(() => {
  delete global.nativeFabricUIManager;
});

const LoomBuffer = require('../LoomBuffer');
const {Instance} = require('../LoomTypes');
const {signal, readonly} = require('../LoomSignals');
const {resolveProps, createSignalText, disposeBindings} = require('../LoomBind');

function makeView(tag) {
  const type = {id: 1, name: 'RCTView', attrs: {opacity: 1, backgroundColor: 2}, process: null, diffs: null};
  const instance = new Instance(tag, type, {opacity: 1}, null, {containerTag: 1});
  instance.placed = true; // created natively: a bound write becomes an Update op
  return instance;
}

describe('LoomBind', () => {
  beforeEach(() => {
    LoomBuffer.writeUpdate.mockClear();
    LoomBuffer.writeOp.mockClear();
    nativeSet.mockClear();
    nativeBind.mockClear();
    nativeUnbind.mockClear();
  });

  it('returns the same props object when nothing is bound', () => {
    const instance = makeView(4);
    const props = {opacity: 0.5};
    expect(resolveProps(instance, props)).toBe(props);
    expect(instance.bindings).toBeUndefined();
  });

  it('resolves a bound prop value once and updates it without a render', () => {
    const fade = signal(1);
    const instance = makeView(4);
    const resolved = resolveProps(instance, {opacity: fade});
    expect(resolved).not.toBeUndefined();
    expect(resolved.opacity).toBe(1);
    expect(instance.bindings.length).toBe(1);
    fade.value = 0.5;
    expect(LoomBuffer.writeUpdate).toHaveBeenCalledTimes(1);
    const [target, before, after] = LoomBuffer.writeUpdate.mock.calls[0];
    expect(target).toBe(instance);
    expect(before.opacity).toBe(1);
    expect(after.opacity).toBe(0.5);
    expect(instance.currentProps.opacity).toBe(0.5);
  });

  it('resolves a flat style value', () => {
    const fade = signal(0.25);
    const instance = makeView(4);
    const resolved = resolveProps(instance, {style: {opacity: fade, width: 10}});
    instance.currentProps = resolved; // what the host config does at create
    expect(resolved.style.opacity).toBe(0.25);
    expect(resolved.style.width).toBe(10);
    fade.value = 0.75;
    const after = LoomBuffer.writeUpdate.mock.calls[0][2];
    expect(after.style).toEqual({opacity: 0.75, width: 10});
  });

  it('binds a signal in a style array layer', () => {
    const fade = signal(1);
    const instance = makeView(4);
    const style = [{width: 10}, {opacity: fade, margin: 2}];
    const resolved = resolveProps(instance, {style});
    instance.currentProps = resolved;
    expect(resolved.style[1].opacity).toBe(1);
    expect(style[1].opacity).toBe(fade); // the element's own style object is not mutated
    fade.value = 0.5;
    const after = LoomBuffer.writeUpdate.mock.calls[0][2];
    expect(after.style[0]).toEqual({width: 10});
    expect(after.style[1]).toEqual({opacity: 0.5, margin: 2});
  });

  it('binds a read-only view exactly like its signal', () => {
    const source = signal(1);
    const view = readonly(source);
    const instance = makeView(4);
    resolveProps(instance, {opacity: view});
    source.value = 0.25;
    expect(LoomBuffer.writeUpdate).toHaveBeenCalledTimes(1);
    expect(LoomBuffer.writeUpdate.mock.calls[0][2].opacity).toBe(0.25);
  });

  it('writes a signal text child as one OP_TEXT on the reserved child tag', () => {
    const title = signal('a');
    const instance = createSignalText({signal: title}, {containerTag: 1}, {isInAParentText: false}, null);
    instance.placed = true; // `place` already created the view with its raw text child
    expect(instance.type.name).toBe('RCTText');
    expect(instance.children[0].text).toBe('a');
    expect(instance.children[0].nativeTag).toBe(instance.nativeTag + 2);
    title.value = 'b';
    expect(LoomBuffer.writeOp).toHaveBeenCalledTimes(1);
    expect(LoomBuffer.writeOp.mock.calls[0]).toEqual([8, instance.nativeTag + 2, 'b']);
    disposeBindings(instance);
    title.value = 'c';
    expect(LoomBuffer.writeOp).toHaveBeenCalledTimes(1);
  });

  it('updates only the pending props of an instance that is not placed yet', () => {
    const fade = signal(1);
    const instance = makeView(4);
    instance.placed = false;
    resolveProps(instance, {opacity: fade});
    fade.value = 0.5;
    expect(LoomBuffer.writeUpdate).not.toHaveBeenCalled();
    expect(instance.currentProps.opacity).toBe(0.5); // `place` writes these props in the CREATE
  });

  it('updates the pending raw text of a signal text that is not placed yet', () => {
    const title = signal('a');
    const instance = createSignalText({signal: title}, {containerTag: 1}, {isInAParentText: false}, null);
    expect(instance.placed).toBe(false);
    title.value = 'b';
    expect(LoomBuffer.writeOp).not.toHaveBeenCalled();
    expect(instance.children[0].text).toBe('b'); // folded into the CREATE by `place`
  });

  it('disposes every binding on unmount', () => {
    const fade = signal(1);
    const instance = makeView(4);
    resolveProps(instance, {opacity: fade});
    disposeBindings(instance);
    expect(instance.bindings).toBeNull();
    fade.value = 0;
    expect(LoomBuffer.writeUpdate).not.toHaveBeenCalled();
  });

  it('drops a binding whose path is no longer a signal', () => {
    const fade = signal(1);
    const instance = makeView(4);
    resolveProps(instance, {opacity: fade});
    resolveProps(instance, {opacity: 0.5});
    expect(instance.bindings).toBeNull();
    fade.value = 0;
    expect(LoomBuffer.writeUpdate).not.toHaveBeenCalled();
  });

  it('coalesces 200 native bindings of one signal into one native set per tick', async () => {
    const fade = signal(1, {native: true});
    const instances = [];
    for (let i = 0; i < 200; i++) {
      const instance = makeView(4 + i * 2);
      resolveProps(instance, {opacity: fade});
      instances.push(instance);
    }
    expect(nativeBind).toHaveBeenCalledTimes(200);
    fade.value = 0.5;
    // One microtask: 200 subscriptions saw it, but the table fans one value out to every node.
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(nativeSet).toHaveBeenCalledTimes(1);
    expect(nativeSet).toHaveBeenLastCalledWith(1, fade.signalId, 0.5);
    // Two writes before the flush: still one call, with the last value.
    fade.value = 0.75;
    fade.value = 0.25;
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(nativeSet).toHaveBeenCalledTimes(2);
    expect(nativeSet).toHaveBeenLastCalledWith(1, fade.signalId, 0.25);
  });

  it('encodes native values like the commit buffer', async () => {
    const background = signal('red', {native: true});
    const instance = makeView(4);
    resolveProps(instance, {backgroundColor: background});
    background.value = 'blue';
    await new Promise(resolve => setTimeout(resolve, 0)); // the coalesced set is one microtask later
    // A string colour reaches native as the processed integer, never as a string.
    expect(nativeSet).toHaveBeenLastCalledWith(1, background.signalId, 0x00ff00);
    // A non-number opacity cannot be owned natively: it falls back to a JS update.
    const opacity = signal(1, {native: true});
    resolveProps(instance, {opacity});
    opacity.value = 'x';
    expect(LoomBuffer.writeUpdate).toHaveBeenCalled();
  });

  it('uses the native signal table for an opt-in paint-only value', async () => {
    const fade = signal(1, {native: true});
    const instance = makeView(4);
    const resolved = resolveProps(instance, {opacity: fade});
    expect(resolved.opacity).toBe(1);
    expect(nativeBind).toHaveBeenCalledWith(1, 4, 'opacity', fade.signalId);
    fade.value = 0.5;
    await new Promise(resolve => setTimeout(resolve, 0)); // coalesced into one microtask
    expect(nativeSet).toHaveBeenCalledWith(1, fade.signalId, 0.5);
    expect(LoomBuffer.writeUpdate).not.toHaveBeenCalled();
    expect(instance.currentProps.opacity).toBe(1);
    disposeBindings(instance);
    expect(nativeUnbind).toHaveBeenCalledWith(1, 4);
  });
});
