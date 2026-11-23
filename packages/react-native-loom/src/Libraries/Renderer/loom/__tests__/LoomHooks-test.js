/**
 * The hooks: `useLoomState` never re-renders, only `useLoomValue` subscribes, and effects keep
 * their lifetime. Uses react-test-renderer, like the repo's other hook tests.
 */
'use strict';

const React = require('react');
const {act, create} = require('react-test-renderer');
const {signal, computed} = require('../LoomSignals');
const {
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

  it('never re-renders from useLoomState, and its setter writes the signal', () => {
    let renders = 0;
    let setter = null;
    let view = null;
    function DisplayOnly() {
      renders++;
      const [value, set] = useLoomState(0);
      setter = set;
      view = value;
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
    expect(view.peek()).toBe(5);
    act(() => {
      setter(value => value + 1);
    });
    expect(view.peek()).toBe(6);
    expect(renders).toBe(1);
  });

  it('does not re-render a component that reads .value in its body either', () => {
    let renders = 0;
    let setter = null;
    function Reader() {
      renders++;
      const [value, set] = useLoomState(0);
      setter = set;
      return React.createElement(Text, null, String(value.value));
    }
    act(() => {
      create(React.createElement(Reader));
    });
    expect(renders).toBe(1);
    act(() => {
      setter(1);
    });
    // No owner rule any more: `useLoomValue` is the one subscribing form.
    expect(renders).toBe(1);
  });

  it('re-renders a useLoomValue subscriber', () => {
    let renders = 0;
    let setter = null;
    let view = null;
    function Subscribed() {
      renders++;
      const [value, set] = useLoomState('x');
      const shown = useLoomValue(value);
      setter = set;
      view = value;
      return React.createElement(Text, null, shown);
    }
    let root;
    act(() => {
      root = create(React.createElement(Subscribed));
    });
    expect(renders).toBe(1);
    expect(root.root.findByType(Text).props.children).toBe('x');
    act(() => {
      setter('y');
    });
    expect(renders).toBe(2);
    expect(root.root.findByType(Text).props.children).toBe('y');
    expect(view.peek()).toBe('y');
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

  it('forwards the native option to the state signal', () => {
    let native = null;
    function Native() {
      const [value] = useLoomState(1, {native: true});
      native = value;
      return React.createElement(Text, null, String(value.peek()));
    }
    act(() => {
      create(React.createElement(Native));
    });
    expect(native.native).toBe(true);
    expect(typeof native.signalId).toBe('number');
  });

  it('keeps one signal for the life of the component', () => {
    let renders = 0;
    const seen = [];
    function Keep() {
      renders++;
      const [value] = useLoomState(1);
      seen.push(value);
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
    expect(seen[0].peek()).toBe(1);
    expect(computed(() => 1).peek()).toBe(1);
  });
});
