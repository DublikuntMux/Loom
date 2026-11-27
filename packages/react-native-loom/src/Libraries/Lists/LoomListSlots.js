/**
 * Cell slots for recycled React rows (plan 7.3): a key keeps its slot while it stays in the window, and a slot freed by a
 * key that left is reused by a key that entered. React keys cells by slot, so the instance (and its hooks' state) is
 * reused for another item, which is what `useRowState` / `useRowEffect` reset on.
 *
 * @flow strict
 * @format
 */

'use strict';

function assignSlots(previous: Map<string, number>, keys: $ReadOnlyArray<string>): {slotOf: Map<string, number>} {
  const wanted: Set<string> = new Set(keys);
  const slotOf: Map<string, number> = new Map();
  const used: Set<number> = new Set();
  for (const [key, slot] of previous) {
    if (wanted.has(key)) {
      slotOf.set(key, slot);
      used.add(slot);
    }
  }
  // Free slots: those of keys that left, then new numbers.
  const free: Array<number> = [];
  let highest = -1;
  for (const slot of previous.values()) {
    highest = Math.max(highest, slot);
  }
  for (let slot = 0; slot <= highest; slot++) {
    if (!used.has(slot)) {
      free.push(slot);
    }
  }
  let next = highest + 1;
  for (let i = 0; i < keys.length; i++) {
    if (!slotOf.has(keys[i])) {
      const slot = free.length > 0 ? free.shift() : next++;
      slotOf.set(keys[i], (slot: any));
    }
  }
  return {slotOf};
}

module.exports = {assignSlots};
