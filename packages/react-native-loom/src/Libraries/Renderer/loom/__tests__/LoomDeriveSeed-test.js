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
      let again = true;
      while (again) {
        again = false;
        for (let l = this.deps; l !== null; l = l.nextDep) {
          const dep = l.dep;
          const value = signals.peekBound(dep);
          if (l.expr !== null) {
            if (dep.version === l.version) {
              continue;
            }
            const at = l.at;
            calls.push([at, signals.upgradeExpr(this, l)]);
            again = true;
            break;
          }
          if (dep.version !== l.version) {
            l.version = dep.version;
            calls.push([l.at, value]);
          }
        }
      }
    },
  };
}

describe('a derived value that adopts the first evaluation of its probe', () => {
  beforeEach(() => {
    signals.setDeriveSeed(true);
  });
  afterEach(() => {
    signals.setDeriveSeed(null);
  });

  it('runs its expression once for the probe and the binding, then again only after a write', () => {
    const a = signals.signal(2);
    const fn = jest.fn(() => a.value * 2);
    const d = signals.derive(fn);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(signals.observerCount(a)).toBe(0); // off its sources until something binds it
    const t = table();
    signals.linkTable(t, d, 1);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(d.peek()).toBe(4);
    expect(signals.observerCount(a)).toBe(1);
    a.value = 5;
    expect(t.calls).toEqual([[1, 10]]);
    expect(fn).toHaveBeenCalledTimes(2);
    a.value = 6; // from here it is a real computed value in the table
    expect(t.calls).toEqual([[1, 10], [1, 12]]);
  });

  it('computes again when a source moved between the probe and the binding', () => {
    const a = signals.signal(1);
    const d = signals.derive(() => a.value + 1);
    a.value = 10;
    const t = table();
    signals.linkTable(t, d, 1);
    expect(d.peek()).toBe(11);
    a.value = 11;
    expect(t.calls).toEqual([[1, 12]]);
  });

  it('follows a derived value that reads a computed value', () => {
    const a = signals.signal(1);
    const double = signals.computed(() => a.value * 2);
    const d = signals.derive(() => double.value + 1);
    const t = table();
    signals.linkTable(t, d, 1);
    expect(d.peek()).toBe(3);
    a.value = 4;
    expect(t.calls).toEqual([[1, 9]]);
  });

  it('is a plain value when the expression reads no signal', () => {
    expect(signals.derive(() => 3 + 4)).toBe(7);
  });
});
