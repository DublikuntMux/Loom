/** The app side of the DevTools panel, against a fake of the dispatcher React Native installs in development. */
'use strict';

global.__DEV__ = true;

function scope() {
  const listeners = new Set();
  return {
    addEventListener: l => listeners.add(l),
    removeEventListener: l => listeners.delete(l),
    emit: v => listeners.forEach(l => l(v)),
  };
}

describe('LoomDevtoolsPanel', () => {
  it('answers hello with the state and streams events after it', () => {
    jest.useFakeTimers();
    const sent = [];
    const domain = {name: 'rozenite', onMessage: scope(), sendMessage: m => sent.push(m)};
    const dispatcher = {
      BINDING_NAME: '__binding__',
      onDomainInitialization: scope(),
      initializeDomain: () => domain,
    };
    global.__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__ = dispatcher;
    global.__binding__ = () => {};
    const {signal} = require('../LoomSignals');
    const s = signal(1, {name: 'panel-sig'}); // loads LoomDevtools, which connects
    domain.onMessage.emit({pluginId: 'react-native-loom', type: 'hello', payload: {}});
    const state = sent.find(m => m.type === 'state');
    expect(state.pluginId).toBe('react-native-loom');
    expect(state.payload.signals.some(x => x.name === 'panel-sig')).toBe(true);
    s.value = 2;
    jest.advanceTimersByTime(150);
    const events = sent.filter(m => m.type === 'events').flatMap(m => m.payload.events);
    expect(events.some(e => e.type === 'signal:write' && e.new === '2')).toBe(true);
    // A message for another plugin is ignored.
    const count = sent.length;
    domain.onMessage.emit({pluginId: 'someone-else', type: 'hello', payload: {}});
    expect(sent.length).toBe(count);
    delete global.__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__;
    delete global.__binding__;
    jest.useRealTimers();
  });
});
