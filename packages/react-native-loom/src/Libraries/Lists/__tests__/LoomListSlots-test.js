/**
 * @format
 * @oncall react_native
 */

'use strict';

const {assignSlots} = require('../LoomListSlots');

describe('assignSlots', () => {
  it('numbers new keys from zero', () => {
    const {slotOf} = assignSlots(new Map(), ['a', 'b', 'c']);
    expect([...slotOf.values()].sort()).toEqual([0, 1, 2]);
  });

  it('keeps the slot of a key that stays', () => {
    const first = assignSlots(new Map(), ['a', 'b', 'c']).slotOf;
    const second = assignSlots(first, ['b', 'c', 'd']).slotOf;
    expect(second.get('b')).toBe(first.get('b'));
    expect(second.get('c')).toBe(first.get('c'));
  });

  it('gives the slot of a key that left to a key that entered', () => {
    const first = assignSlots(new Map(), ['a', 'b', 'c']).slotOf;
    const second = assignSlots(first, ['b', 'c', 'd']).slotOf;
    expect(second.get('d')).toBe(first.get('a'));
  });

  it('never gives two keys one slot', () => {
    let slots = new Map();
    for (let round = 0; round < 50; round++) {
      const keys = [];
      for (let i = 0; i < 8; i++) {
        keys.push('k' + ((round * 3 + i) % 40));
      }
      slots = assignSlots(slots, keys).slotOf;
      expect(new Set(slots.values()).size).toBe(slots.size);
    }
  });
});
