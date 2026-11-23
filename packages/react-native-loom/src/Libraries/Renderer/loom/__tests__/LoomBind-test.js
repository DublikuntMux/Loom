/**
 * The signal bindings against a fake commit buffer: one update per write, a text child as one
 * `OP_TEXT`, native mode skipping the buffer, and disposal on unmount.
 */
'use strict';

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

const LoomBuffer = require('../LoomBuffer');
const {Instance} = require('../LoomTypes');
const {signal, readonly} = require('../LoomSignals');
const {resolveProps, createSignalText, disposeBindings} = require('../LoomBind');

function makeView(tag) {
  const type = {id: 1, name: 'RCTView', attrs: {opacity: 1, backgroundColor: 2}, process: null, diffs: null};
  return new Instance(tag, type, {opacity: 1}, null, {containerTag: 1});
}

describe('LoomBind', () => {
  beforeEach(() => {
    LoomBuffer.writeUpdate.mockClear();
    LoomBuffer.writeOp.mockClear();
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
    expect(resolved.style.opacity).toBe(0.25);
    expect(resolved.style.width).toBe(10);
    fade.value = 0.75;
    const after = LoomBuffer.writeUpdate.mock.calls[0][2];
    expect(after.style).toEqual({opacity: 0.75, width: 10});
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

  it('uses the native signal table for an opt-in paint-only value', () => {
    const nativeSet = jest.fn();
    const nativeBind = jest.fn();
    const nativeUnbind = jest.fn();
    global.nativeFabricUIManager = {
      loomSignalSet: nativeSet,
      loomSignalBind: nativeBind,
      loomSignalUnbind: nativeUnbind,
      loomSignalKeys: ['opacity'],
    };
    try {
      const fade = signal(1, {native: true});
      const instance = makeView(4);
      const resolved = resolveProps(instance, {opacity: fade});
      expect(resolved.opacity).toBe(1);
      expect(nativeBind).toHaveBeenCalledWith(1, 4, 'opacity', fade.signalId);
      fade.value = 0.5;
      expect(nativeSet).toHaveBeenCalledWith(1, fade.signalId, 0.5);
      expect(LoomBuffer.writeUpdate).not.toHaveBeenCalled();
      expect(instance.currentProps.opacity).toBe(1);
      disposeBindings(instance);
      expect(nativeUnbind).toHaveBeenCalledWith(1, 4);
    } finally {
      delete global.nativeFabricUIManager;
    }
  });
});
