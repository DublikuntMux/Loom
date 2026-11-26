/**
 * A harness over a fresh module registry that renders through Loom's renderer and sends native touch and
 * layout events to it, for the event tests (`LoomEvents-test.js`, `LoomBlock-test.js`). The test file mocks
 * `LoomBuffer`, `LoomRNContract`, the ReactFabric shim and `NativeDOM`; this file only builds the harness.
 */
'use strict';

const phased = name => ({phasedRegistrationNames: {bubbled: 'on' + name, captured: 'on' + name + 'Capture'}});
const VIEW_CONFIG = {
  uiViewClassName: 'RCTView',
  validAttributes: {},
  bubblingEventTypes: {
    topTouchStart: phased('TouchStart'),
    topTouchMove: phased('TouchMove'),
    topTouchEnd: phased('TouchEnd'),
    topTouchCancel: phased('TouchCancel'),
  },
  directEventTypes: {topLayout: {registrationName: 'onLayout'}},
};

let touchId = 0;

/** A harness over a fresh module registry with the flag set: render, then send native events. */
function setup(flagOn, {settings = {}, extra = {}} = {}) {
  jest.resetModules();
  const fabricUI = {
    loomSettings: settings,
    registerEventHandler: handler => {
      fabricUI.handler = handler;
    },
    setIsJSResponder: jest.fn(),
    loomNode: (tag, name, handle) => ({tag, name, handle}),
    ...extra,
  };
  global.nativeFabricUIManager = fabricUI;
  const Registry = require('react-native/Libraries/Renderer/shims/ReactNativeViewConfigRegistry');
  Registry.register('RCTView', () => VIEW_CONFIG);
  require('react-native/react-private-interface').ReactNativeFeatureFlags.override({
    enableNativeEventTargetEventDispatching: () => flagOn,
  });
  const React = require('react');
  const {act} = React;
  const Renderer = require('../../src/Libraries/Renderer/loom/LoomRenderer');
  const {getInternalInstanceHandleFromPublicInstance} = require('react-native/react-private-interface');
  let rootTag = 0;
  const harness = {
    ui: fabricUI,
    React,
    act,
    mount(element) {
      act(() => {
        Renderer.render(element, ++rootTag, null, true);
      });
    },
    /** Renders into the root `mount` made (an update of the same tree). */
    update(element) {
      act(() => {
        Renderer.render(element, rootTag, null, true);
      });
    },
    /** One native touch event on `ref.current`: `touches` are the fingers still down after it. */
    touch(type, ref, {x = 10, y = 10, id = 0} = {}) {
      const handle = getInternalInstanceHandleFromPublicInstance(ref.current);
      const touch = {identifier: id, target: handle.stateNode.nativeTag, pageX: x, pageY: y, locationX: x, locationY: y, timestamp: ++touchId};
      const ending = type === 'topTouchEnd' || type === 'topTouchCancel';
      const payload = {target: touch.target, identifier: id, pageX: x, pageY: y, locationX: x, locationY: y, timestamp: touch.timestamp, changedTouches: [touch], touches: ending ? [] : [touch]};
      act(() => {
        fabricUI.handler(handle, type, payload, 1);
      });
    },
    tap(ref, position) {
      harness.touch('topTouchStart', ref, position);
      harness.touch('topTouchEnd', ref, position);
    },
  };
  return harness;
}


module.exports = {setup, VIEW_CONFIG};
