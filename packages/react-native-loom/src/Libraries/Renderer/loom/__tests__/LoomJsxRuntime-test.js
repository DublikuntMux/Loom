'use strict';

// The runtime Metro substitutes for `react/jsx-runtime` and `react/jsx-dev-runtime`. Without the Loom
// renderer's native binding it must be a transparent pass-through of React's own runtime.

global.__DEV__ = true;

const loomRuntime = require('../LoomJsxRuntime');
const real = require('react/jsx-runtime');

describe('LoomJsxRuntime', () => {
  test('exports jsx, jsxs and jsxDEV with the real Fragment', () => {
    expect(typeof loomRuntime.jsx).toBe('function');
    expect(typeof loomRuntime.jsxs).toBe('function');
    expect(typeof loomRuntime.jsxDEV).toBe('function');
    expect(loomRuntime.Fragment).toBe(real.Fragment);
  });

  test('jsx and jsxDEV create the same element as React', () => {
    const expected = real.jsx('div', {id: 'a'}, 'k');
    expect(loomRuntime.jsx('div', {id: 'a'}, 'k')).toEqual(expected);
    expect(loomRuntime.jsxDEV('div', {id: 'a'}, 'k', false, undefined, undefined)).toEqual(expected);
  });

  test('static children (jsxs, or jsxDEV with isStaticChildren) take the real jsxs path', () => {
    // React's development jsxs freezes the static children list; jsx validates it as a dynamic list.
    const viaJsxs = [real.jsx('b', {}, 'a'), real.jsx('i', {}, 'b')];
    loomRuntime.jsxs('p', {children: viaJsxs});
    expect(Object.isFrozen(viaJsxs)).toBe(true);
    const viaDev = [real.jsx('b', {}, 'a'), real.jsx('i', {}, 'b')];
    loomRuntime.jsxDEV('p', {children: viaDev}, undefined, true);
    expect(Object.isFrozen(viaDev)).toBe(true);
    const dynamic = [real.jsx('b', {}, 'a'), real.jsx('i', {}, 'b')];
    loomRuntime.jsxDEV('p', {children: dynamic}, undefined, false);
    expect(Object.isFrozen(dynamic)).toBe(false);
  });

  test('React 19.3 treats the children of jsxs as validated and those of jsx as unvalidated', () => {
    // The development reconciler asks an unvalidated keyless child for a key, so a call that is `jsxs` to the
    // app must stay `jsxs` here: forwarding it to `jsx` would add key warnings the app never had.
    const keyless = () => [real.jsx('b', {}), real.jsx('i', {})];
    const viaJsxs = loomRuntime.jsxs('p', {children: keyless()});
    const viaDev = loomRuntime.jsxDEV('p', {children: keyless()}, undefined, true);
    const viaJsx = loomRuntime.jsx('p', {children: keyless()});
    expect(viaJsxs.props.children.map(child => child._store.validated)).toEqual([1, 1]);
    expect(viaDev.props.children.map(child => child._store.validated)).toEqual([1, 1]);
    expect(viaJsx.props.children.map(child => child._store.validated)).toEqual([0, 0]);
  });

  test('names the component a signal prop was passed to in the untracked render-read warning (development)', () => {
    const React = require('react');
    const {act, create} = require('react-test-renderer');
    const {signal} = require('../LoomSignals');
    require('../LoomHooks'); // installs the render probe the warning needs
    global.IS_REACT_ACT_ENVIRONMENT = true;
    const shared = signal(3, {name: 'handed'});
    function Reader({sig}) {
      return real.jsx('LoomTestText', {children: String(sig.value)});
    }
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    let renderer;
    act(() => {
      renderer = create(loomRuntime.jsx(Reader, {sig: shared}));
    });
    act(() => {
      renderer.unmount();
    });
    const message = warn.mock.calls.map(call => call[0]).find(text => /handed\.value/.test(text));
    warn.mockRestore();
    expect(message).toMatch(/passed to <Reader>/);
    expect(React).toBeDefined();
  });
});
