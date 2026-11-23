/**
 * The signal core: notification, batching, laziness and disposal.
 */
'use strict';

const {signal, computed, effect, batch, untracked, isSignal, readonly} = require('../LoomSignals');

describe('Loom signals', () => {
  it('runs an effect once for a diamond of computed values', () => {
    const a = signal(1);
    const b = computed(() => a.value * 2);
    const c = computed(() => a.value + 1);
    const d = computed(() => b.value + c.value);
    let runs = 0;
    let seen = null;
    const dispose = effect(() => {
      runs++;
      seen = d.value;
    });
    expect(runs).toBe(1);
    expect(seen).toBe(4);
    a.value = 2;
    expect(runs).toBe(2);
    expect(seen).toBe(6);
    dispose();
  });

  it('notifies once per batch', () => {
    const a = signal(0);
    let runs = 0;
    const dispose = effect(() => {
      a.value;
      runs++;
    });
    expect(runs).toBe(1);
    const returned = batch(() => {
      a.value = 1;
      a.value = 2;
      return 'done';
    });
    expect(returned).toBe('done');
    expect(runs).toBe(2);
    dispose();
  });

  it('computes lazily and caches until a dependency changes', () => {
    const a = signal(1);
    let calls = 0;
    const doubled = computed(() => {
      calls++;
      return a.value * 2;
    });
    expect(calls).toBe(0);
    expect(doubled.peek()).toBe(2);
    expect(calls).toBe(1);
    expect(doubled.peek()).toBe(2);
    expect(calls).toBe(1);
    a.value = 2;
    expect(calls).toBe(1);
    expect(doubled.peek()).toBe(4);
    expect(calls).toBe(2);
  });

  it('stops notifying after dispose', () => {
    const a = signal(0);
    let runs = 0;
    const dispose = effect(() => {
      a.value;
      runs++;
    });
    a.value = 1;
    expect(runs).toBe(2);
    dispose();
    a.value = 2;
    expect(runs).toBe(2);
    expect(a.peek()).toBe(2);
  });

  it('runs the previous cleanup before the next run and on dispose', () => {
    const a = signal(0);
    const log = [];
    const dispose = effect(() => {
      const value = a.value;
      log.push('run ' + value);
      return () => log.push('cleanup ' + value);
    });
    a.value = 1;
    expect(log).toEqual(['run 0', 'cleanup 0', 'run 1']);
    dispose();
    expect(log).toEqual(['run 0', 'cleanup 0', 'run 1', 'cleanup 1']);
  });

  it('treats an equal write as a no-op', () => {
    const a = signal(1);
    let runs = 0;
    const dispose = effect(() => {
      a.value;
      runs++;
    });
    a.value = 1;
    expect(runs).toBe(1);
    a.value = 2;
    expect(runs).toBe(2);
    dispose();
  });

  it('does not track reads inside untracked', () => {
    const a = signal(0);
    let runs = 0;
    const dispose = effect(() => {
      untracked(() => a.value);
      runs++;
    });
    a.value = 1;
    expect(runs).toBe(1);
    dispose();
  });

  it('subscribes without the initial call and unsubscribes', () => {
    const a = signal(0);
    const seen = [];
    const unsubscribe = a.subscribe(value => seen.push(value));
    expect(seen).toEqual([]);
    a.value = 1;
    a.value = 2;
    expect(seen).toEqual([1, 2]);
    unsubscribe();
    a.value = 3;
    expect(seen).toEqual([1, 2]);
  });

  it('offers a read-only view over the same node', () => {
    const source = signal(1);
    const view = readonly(source);
    expect(isSignal(view)).toBe(true);
    expect(view.peek()).toBe(1);
    expect(`${view}`).toBe('1');
    expect(view.valueOf()).toBe(1);

    let runs = 0;
    const dispose = effect(() => {
      view.value;
      runs++;
    });
    source.value = 2;
    expect(runs).toBe(2);

    const seen = [];
    const unsubscribe = view.subscribe(value => seen.push(value));
    source.value = 4;
    expect(seen).toEqual([4]);
    unsubscribe();

    expect(() => {
      view.value = 3;
    }).toThrow('Loom: write through the setter returned by useLoomState');
    expect(source.peek()).toBe(4);
    dispose();
  });

  it('exposes signals to template strings and isSignal', () => {
    const a = signal(5);
    expect(`${a}`).toBe('5');
    expect(a.valueOf()).toBe(5);
    expect(isSignal(a)).toBe(true);
    expect(isSignal({})).toBe(false);
    expect(isSignal(null)).toBe(false);
    const derived = computed(() => a.value + 1);
    expect(`${derived}`).toBe('6');
  });

  it('throws instead of looping forever when an effect writes its own source', () => {
    const a = signal(0);
    expect(() =>
      effect(() => {
        a.value = a.value + 1;
      }),
    ).toThrow(/effect loop/);
  });
});
