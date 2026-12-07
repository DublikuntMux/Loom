/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

'use strict';

const Sources = require('../LoomSources');

describe('createSource', () => {
  afterEach(() => {
    delete global.nativeFabricUIManager;
  });

  it('gives each channel as a native value and publishes through the host', () => {
    const ids = new Map();
    const set = jest.fn();
    global.nativeFabricUIManager = {
      loomSourceRegister: (name, count) => {
        if (!ids.has(name)) {
          ids.set(name, 0x40000001 + ids.size);
        }
        return ids.get(name);
      },
      loomSourceSet: set,
      loomSourceRead: jest.fn(() => 7),
    };
    const source = Sources.createSource('acme.scene', ['yaw', 'pitch']);
    expect(source.id).toBe(0x40000001);
    expect(Sources.toSpec(source.pitch.mul(2))).toEqual(['mul', ['source', 0x40000001, 1], 2]);
    source.set('yaw', 0.5);
    source.set({pitch: 1.5});
    source.set(1, 2);
    expect(set.mock.calls).toEqual([
      [0x40000001, 0, 0.5],
      [0x40000001, 1, 1.5],
      [0x40000001, 1, 2],
    ]);
    expect(source.read('yaw')).toBe(7);
    expect(Sources.createSource('acme.scene', ['yaw', 'pitch']).id).toBe(source.id);
  });

  it('rejects bad names, channels and values', () => {
    global.nativeFabricUIManager = {loomSourceRegister: () => 1, loomSourceSet: jest.fn(), loomSourceRead: () => 0};
    expect(() => Sources.createSource('', ['a'])).toThrow(/name first/);
    expect(() => Sources.createSource('a.b', ['id'])).toThrow(/channel/);
    expect(() => Sources.createSource('a.b', ['x', 'x'])).toThrow(/twice/);
    const source = Sources.createSource('a.b', 2);
    expect(() => source.set('nope', 1)).toThrow(/no channel/);
    expect(() => source.set(0, NaN)).toThrow(/numbers/);
    expect(() => Sources.toSpec(3)).toThrow(/native value/);
    expect(() => Sources.asProp(3)).toThrow(/native value/);
    expect(Sources.asProp(source[0])).toBe(source[0]);
  });

  it('works without the Loom host: nothing is published and reads give 0', () => {
    const source = Sources.createSource('acme.scene', ['yaw']);
    source.set('yaw', 1);
    expect(source.read('yaw')).toBe(0);
    expect(Sources.isNativeValue(source.yaw)).toBe(true);
  });
});
