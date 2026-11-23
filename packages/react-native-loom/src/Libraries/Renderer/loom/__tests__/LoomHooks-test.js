/**
 * The hooks: the owner re-render rule, effect lifetime and subscription, using
 * react-test-renderer (the same renderer the repo's other hook tests use).
 */
'use strict';

const React = require('react');
const {act, create} = require('react-test-renderer');
const {signal, computed} = require('../LoomSignals');
const {
  useLoomSignal,
  useLoomState,
  useLoomComputed,
  useLoomEffect,
  useLoomMount,
  useLoomValue,
} = require('../LoomHooks');
const Text = 'LoomTestText'; // a host type: no React Native components in the test environment

describe('Loom hooks', () => {
  it('does not re-render for a display-only read', () => {
    const sig = signal('a');
    let renders = 0;
    function Display() {
      renders++;
      return React.createElement(Text, null, `${sig}`);
    }
    act(() => {
      create(React.createElement(Display));
    });
    expect(renders).toBe(1);
    act(() => {
      sig.value = 'b';
    });
    // The binding updates the host; the component never read `.value`.
    expect(renders).toBe(1);
    expect(sig.peek()).toBe('b');
  });

  it('does not re-render a useLoomState owner that only displays its signal', () => {
    let renders = 0;
    let setter = null;
    function DisplayOnly() {
      renders++;
      const [value, set] = useLoomState(0);
      setter = set;
      return React.createElement(Text, null, `${value}`);
    }
    act(() => {
      create(React.createElement(DisplayOnly));
    });
    expect(renders).toBe(1);
    act(() => {
      setter(5);
    });
    expect(renders).toBe(1);
  });

  it('re-renders a useLoomState owner whose render body reads .value', () => {
    let renders = 0;
    let setter = null;
    let latest = null;
    function Counter() {
      renders++;
      const [value, set] = useLoomState(0);
      setter = set;
      latest = value.peek();
      return React.createElement(Text, null, String(value.value));
    }
    let root;
    act(() => {
      root = create(React.createElement(Counter));
    });
    expect(renders).toBe(1);
    expect(root.root.findByType(Text).props.children).toBe('0');
    act(() => {
      setter(1);
    });
    expect(renders).toBe(2);
    expect(latest).toBe(1);
    expect(root.root.findByType(Text).props.children).toBe('1');
    act(() => {
      setter(value => value + 1);
    });
    expect(renders).toBe(3);
    expect(latest).toBe(2);
  });

  it('runs an effect after commit and re-runs it on a signal change', () => {
    const sig = signal(0);
    const seen = [];
    function Watch() {
      useLoomEffect(() => {
        seen.push(sig.value);
      });
      return null;
    }
    act(() => {
      create(React.createElement(Watch));
    });
    expect(seen).toEqual([0]);
    act(() => {
      sig.value = 1;
    });
    expect(seen).toEqual([0, 1]);
  });

  it('runs the effect cleanup on unmount', () => {
    const log = [];
    function Mounted() {
      useLoomMount(() => {
        log.push('mount');
        return () => log.push('unmount');
      });
      return null;
    }
    let root;
    act(() => {
      root = create(React.createElement(Mounted));
    });
    expect(log).toEqual(['mount']);
    act(() => {
      root.unmount();
    });
    expect(log).toEqual(['mount', 'unmount']);
  });

  it('survives StrictMode double-mounting', () => {
    const sig = signal(0);
    let runs = 0;
    let cleanups = 0;
    function Watch() {
      useLoomEffect(() => {
        sig.value;
        runs++;
        return () => {
          cleanups++;
        };
      });
      return null;
    }
    act(() => {
      create(React.createElement(React.StrictMode, null, React.createElement(Watch)));
    });
    expect(runs).toBe(2);
    expect(cleanups).toBe(1);
    act(() => {
      sig.value = 1;
    });
    expect(runs).toBe(3);
  });

  it('re-renders a useLoomValue subscriber', () => {
    const sig = signal('x');
    let renders = 0;
    function Show() {
      renders++;
      return React.createElement(Text, null, useLoomValue(sig));
    }
    let root;
    act(() => {
      root = create(React.createElement(Show));
    });
    expect(renders).toBe(1);
    expect(root.root.findByType(Text).props.children).toBe('x');
    act(() => {
      sig.value = 'y';
    });
    expect(renders).toBe(2);
    expect(root.root.findByType(Text).props.children).toBe('y');
  });

  it('keeps a computed value across renders and sees the latest closure', () => {
    const base = signal(2);
    let factor = 3;
    let renders = 0;
    let compute = null;
    function Doubled() {
      renders++;
      const doubled = useLoomComputed(() => base.value * factor);
      compute = doubled;
      return React.createElement(Text, null, String(doubled.value));
    }
    act(() => {
      create(React.createElement(Doubled));
    });
    expect(compute.peek()).toBe(6);
    factor = 4;
    act(() => {
      base.value = 5;
    });
    // A computed read in render is a plain value read: it updates on the next render (or through
    // `useLoomValue(computed)`), which is the documented limit of phase 5b derivations.
    expect(compute.peek()).toBe(20);
    expect(renders).toBe(1);
  });

  it('creates useLoomSignal once', () => {
    let renders = 0;
    const seen = [];
    function Keep() {
      renders++;
      const sig = useLoomSignal(1);
      seen.push(sig);
      return null;
    }
    let root;
    act(() => {
      root = create(React.createElement(Keep));
    });
    act(() => {
      root.update(React.createElement(Keep));
    });
    expect(renders).toBe(2);
    expect(seen[0]).toBe(seen[1]);
    expect(computed(() => 1).peek()).toBe(1);
  });
});
