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

  test('an untracked render read is a LogBox error naming the component and what it read (development)', () => {
    const React = require('react');
    const {act, create} = require('react-test-renderer');
    const {signal} = require('../LoomSignals');
    const {createStore} = require('../LoomStore');
    require('../LoomHooks'); // installs the render probe the error needs
    global.IS_REACT_ACT_ENVIRONMENT = true;
    const shared = signal(3, {name: 'handed'});
    const app = createStore({user: {name: 'Ann'}}, {name: 'app'});
    function Reader({sig, user}) {
      return real.jsx('LoomTestText', {children: String(sig.value) + user.name});
    }
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    let renderer;
    act(() => {
      renderer = create(loomRuntime.jsx(Reader, {sig: shared, user: app.user}));
    });
    act(() => {
      renderer.unmount();
    });
    const messages = error.mock.calls.map(call => String(call[0]));
    error.mockRestore();
    expect(messages.find(text => /handed\.value/.test(text))).toMatch(/^Loom: <Reader> read `handed\.value` while rendering .* nothing tracks it/);
    expect(messages.find(text => /app\.user\.name/.test(text))).toMatch(/^Loom: <Reader> read `app\.user\.name`/);
    expect(React).toBeDefined();
  });

  test('a store passed to a native view is a LogBox error (development)', () => {
    const {signal} = require('../LoomSignals');
    const {createStore, snapshot} = require('../LoomStore');
    signal(0); // the checks are inert until Loom state exists
    const app = createStore({style: {opacity: 1}});
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    loomRuntime.jsx('RCTView', {style: app.style});
    loomRuntime.jsx('RCTView', {style: snapshot(app.style)});
    const messages = error.mock.calls.map(call => String(call[0]));
    error.mockRestore();
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatch(/a store was passed to the `style` prop of the native view <RCTView>/);
  });
});
