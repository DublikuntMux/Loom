'use strict';

const signals = require('../LoomSignals');

function table() {
  const calls = [];
  return {
    calls,
    state: 0,
    disposed: false,
    deps: null,
    depsTail: null,
    isEffect: true,
    isMulti: true,
    fire() {
      for (let l = this.deps; l !== null; l = l.nextDep) {
        const value = signals.peekBound(l.dep);
        if (l.dep.version !== l.version) {
          l.version = l.dep.version;
          calls.push([l.at, value]);
        }
      }
    },
  };
}

describe('a table observing several signals with one record', () => {
  it('queues once per flush and fires only the links whose signal moved', () => {
    const a = signals.signal(1);
    const b = signals.signal('x');
    const t = table();
    expect(signals.linkTable(t, a, 10)).toBe(true);
    expect(signals.linkTable(t, b, 20)).toBe(true);
    signals.batch(() => {
      a.value = 2;
      a.value = 3;
    });
    expect(t.calls).toEqual([[10, 3]]);
    t.calls.length = 0;
    signals.batch(() => {
      a.value = 4;
      b.value = 'y';
    });
    expect(t.calls).toEqual([[10, 4], [20, 'y']]);
  });

  it('follows a computed value, firing only when its value changed', () => {
    const a = signals.signal(1);
    const double = signals.computed(() => a.value * 2);
    const t = table();
    signals.linkTable(t, double, 1);
    a.value = 2;
    expect(t.calls).toEqual([[1, 4]]);
  });

  it('releases one link by its tag and drops the rest on unobserve', () => {
    const a = signals.signal(1);
    const b = signals.signal(1);
    const t = table();
    signals.linkTable(t, a, 1);
    signals.linkTable(t, b, 2);
    expect(signals.releaseTableLink(t, 1)).toBe(true);
    expect(signals.releaseTableLink(t, 1)).toBe(false);
    expect(signals.observerCount(a)).toBe(0);
    a.value = 5;
    expect(t.calls).toEqual([]);
    b.value = 5;
    expect(t.calls).toEqual([[2, 5]]);
    signals.unobserve(t);
    expect(signals.observerCount(b)).toBe(0);
  });

  it('is not a Loom signal for anything else', () => {
    expect(signals.linkTable(table(), {value: 1}, 1)).toBe(false);
  });
});
