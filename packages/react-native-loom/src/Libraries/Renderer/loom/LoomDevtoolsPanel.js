/**
 * The app side of the Loom panel in React Native DevTools. The panel (`dist/devtools/panel.html`, an iframe the
 * Rozenite middleware serves from this package) and the app exchange `{pluginId, type, payload}` messages over
 * the `rozenite` domain of the DevTools dispatcher React Native installs in development; nothing here needs a
 * package beyond the Metro one that serves the panel. Development only: LoomDevtools is the only caller.
 *
 *   panel -> app   hello | refresh | clear | verbose {value} | highlight {tag} | unhighlight
 *                  | snapshot-delete {route} | snapshot-disable {route}
 *   app -> panel   state {signals, snapshots, counters, commitStats, verbose, events}
 *                  | events {events} | highlight-result {tag, ok}
 */
'use strict';

const PLUGIN_ID = 'react-native-loom';
const DOMAIN = 'rozenite';
const FLUSH_MS = 100;
const FLUSH_MAX = 300;

let started = false;
let domain = null;
let unsubscribe = null;
let queue = [];
let flushTimer = null;
let Devtools = null;

function dispatcher() {
  const d = globalThis.__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__;
  return d != null && typeof d.initializeDomain === 'function' ? d : null;
}

function send(type, payload) {
  if (domain === null) {
    return;
  }
  try {
    domain.sendMessage({pluginId: PLUGIN_ID, type, payload});
  } catch {
    // the frontend went away; the next hello reconnects
  }
}

function state() {
  return {
    signals: Devtools.listSignals(),
    stores: Devtools.listStores(),
    compiled: Devtools.listCompiled(),
    snapshots: Devtools.nativeSnapshots(),
    counters: {...Devtools.counters},
    foldCounts: {...Devtools.foldCounts},
    commitStats: Devtools.nativeCommitStats(),
    verbose: Devtools.isVerbose(),
    events: Devtools.getEvents().slice(-FLUSH_MAX),
  };
}

function flush() {
  flushTimer = null;
  if (queue.length === 0) {
    return;
  }
  const events = queue.length > FLUSH_MAX ? queue.slice(-FLUSH_MAX) : queue;
  queue = [];
  send('events', {events});
}

function startStreaming() {
  if (unsubscribe !== null) {
    return;
  }
  unsubscribe = Devtools.subscribe(event => {
    queue.push(event);
    if (flushTimer === null) {
      flushTimer = setTimeout(flush, FLUSH_MS);
    }
  });
}

function onMessage(message) {
  if (message == null || message.pluginId !== PLUGIN_ID) {
    return;
  }
  const payload = message.payload || {};
  switch (message.type) {
    case 'hello':
    case 'refresh':
      startStreaming();
      send('state', state());
      break;
    case 'clear':
      Devtools.clear();
      send('state', state());
      break;
    case 'verbose':
      Devtools.setVerbose(payload.value === true);
      break;
    case 'highlight':
      send('highlight-result', {tag: payload.tag, ok: Devtools.highlight(payload.tag)});
      break;
    case 'unhighlight':
      Devtools.unhighlight();
      break;
    case 'snapshot-delete':
      Devtools.deleteSnapshot(payload.route);
      send('state', state());
      break;
    case 'snapshot-disable':
      Devtools.disableSnapshot(payload.route);
      send('state', state());
      break;
  }
}

function attach(next) {
  if (next.name !== DOMAIN) {
    return;
  }
  domain = next;
  next.onMessage.addEventListener(onMessage);
}

/** Joins the DevTools frontend's `rozenite` domain, now or when the frontend connects. */
function connect(devtools) {
  if (started) {
    return;
  }
  const d = dispatcher();
  if (d === null) {
    return; // not a React Native DevTools session (React Native installs the dispatcher in setup-env)
  }
  started = true;
  Devtools = devtools;
  d.onDomainInitialization.addEventListener(next => {
    if (domain !== null) {
      domain.onMessage.removeEventListener(onMessage);
    }
    attach(next);
  });
  if (globalThis[d.BINDING_NAME] != null) {
    const existing = d.initializeDomain(DOMAIN);
    if (existing != null) {
      attach(existing);
    }
  }
}

module.exports = {connect, onMessage, PLUGIN_ID};
