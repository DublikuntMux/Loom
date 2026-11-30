/**
 * The overlay's implementation: a pill that opens a compact panel with the same tabs as the DevTools
 * panel (Signals, Renders, Compiler, Snapshots, Renderer), all read from the event stream (LoomDevtools.js).
 * Written with `createElement` and React Native's own components, nothing else.
 */
'use strict';

const React = require('react');
const Devtools = require('./LoomDevtools');

const {useEffect, useReducer, useState} = React;
const h = React.createElement;

const TABS = ['Signals', 'Renders', 'Compiler', 'Snapshots', 'Renderer'];
const REFRESH_MS = 250;

function rn() {
  return require('react-native');
}

function colors(scheme) {
  return scheme === 'light'
    ? {bg: '#fffffff2', fg: '#111111', dim: '#666666', accent: '#0a6cff', line: '#00000022', warn: '#b45f00'}
    : {bg: '#1c1c1ef2', fg: '#f2f2f7', dim: '#9a9aa5', accent: '#4da3ff', line: '#ffffff22', warn: '#ffb454'};
}

/** Re-renders the overlay at most every REFRESH_MS while it is open, whenever the stream has news. */
function useStream(active) {
  const [, bump] = useReducer(n => n + 1, 0);
  useEffect(() => {
    if (!active) {
      return undefined;
    }
    let timer = null;
    const unsubscribe = Devtools.subscribe(() => {
      if (timer === null) {
        timer = setTimeout(() => {
          timer = null;
          bump();
        }, REFRESH_MS);
      }
    });
    bump();
    return () => {
      unsubscribe();
      if (timer !== null) {
        clearTimeout(timer);
      }
    };
  }, [active]);
}

function Row({c, children, onPress, style}) {
  const {Pressable, Text} = rn();
  const text = h(Text, {style: {color: c.fg, fontSize: 11}}, children);
  return onPress != null
    ? h(Pressable, {onPress, style: [{paddingVertical: 3}, style]}, text)
    : h(Text, {style: [{color: c.fg, fontSize: 11, paddingVertical: 2}, style]}, children);
}

function SignalsTab({c}) {
  const signals = Devtools.listSignals();
  const stores = Devtools.listStores();
  const writes = Devtools.getEvents().filter(e => e.type === 'signal:write').slice(-12).reverse();
  const {Text, View} = rn();
  return h(
    View,
    null,
    signals.length === 0 ? h(Row, {c}, 'No signals yet.') : null,
    stores.length > 0 ? h(Text, {style: {color: c.accent, fontSize: 12}}, 'Stores (each field read by a binding or a render is a signal below)') : null,
    stores.map(st => h(Row, {key: st.name + st.place, c}, st.name + (st.place ? '  ' + st.place : '') + '  ' + st.value)),
    signals.map(s =>
      h(
        View,
        {key: s.id, style: {borderBottomWidth: 1, borderColor: c.line, paddingVertical: 4}},
        h(Text, {style: {color: c.fg, fontSize: 12, fontWeight: '600'}}, s.name + '  (' + s.kind + (s.native ? ', native' : '') + ')'),
        s.place ? h(Row, {c, style: {color: c.dim}}, s.place) : null,
        h(Row, {c}, 'value ' + s.value),
        s.sources.length > 0 ? h(Row, {c, style: {color: c.dim}}, 'reads ' + s.sources.join(', ')) : null,
        s.bindings.map(b =>
          h(
            Row,
            {
              key: b.tag + b.path,
              c,
              onPress: () => Devtools.highlight(b.tag),
              style: {opacity: 0.9},
            },
            '  view ' + b.tag + '  ' + b.path + '  [' + b.mode + (b.reason ? ': ' + b.reason : '') + ']  (tap to highlight)',
          ),
        ),
      ),
    ),
    h(Text, {style: {color: c.accent, fontSize: 12, marginTop: 8}}, 'Write log'),
    writes.map(e => h(Row, {key: e.seq, c}, e.name + ': ' + e.old + ' -> ' + e.new)),
  );
}

function RendersTab({c}) {
  const events = Devtools.getEvents();
  const byComponent = {};
  for (const e of events) {
    if (e.type === 'render:signal') {
      const key = e.component + (e.place ? ' (' + e.place + ')' : '') + '  <- ' + (e.cause || 'a signal');
      byComponent[key] = (byComponent[key] || 0) + 1;
    }
  }
  const tracked = events.filter(e => e.type === 'render:track');
  const {Text, View} = rn();
  return h(
    View,
    null,
    h(Text, {style: {color: c.accent, fontSize: 12}}, 'Re-rendered by a signal read in the body (component <- written signal)'),
    Object.keys(byComponent).length === 0 ? h(Row, {c}, 'None yet.') : null,
    Object.keys(byComponent).map(k => h(Row, {key: k, c}, byComponent[k] + 'x  ' + k)),
    h(Text, {style: {color: c.accent, fontSize: 12, marginTop: 8}}, 'Mounted components that track signals'),
    tracked.slice(-12).map(e => h(Row, {key: e.seq, c}, e.component + (e.place ? '  ' + e.place : ''))),
    h(Text, {style: {color: c.accent, fontSize: 12, marginTop: 8}}, 'loomComponent bodies that ran again'),
    events.filter(e => e.type === 'component:rerun').map(e => h(Row, {key: e.seq, c}, e.component + ': a hook inside it re-rendered it (React state, context or a signal read)')),
    h(Text, {style: {color: c.accent, fontSize: 12, marginTop: 8}}, 'Fold'),
    h(Row, {c}, 'compiled trees: ' + Devtools.foldCounts.compiled + '  plugin fallbacks: ' + Devtools.foldCounts.fallback + '  unfolded renders: ' + Devtools.foldCounts.none),
    events.filter(e => e.type === 'fold:fallback').slice(-6).map(e => h(Row, {key: e.seq, c, style: {color: c.warn}}, 'fallback: ' + e.reason + ' (' + e.place + ')')),
  );
}

const KIND_TEXT = {
  bind: 'bound (no render)',
  derive: 'bound as a computed (no render)',
  track: 'tracked: re-renders on the Loom state its render reads',
  untracked: 'not tracked: its render reads no Loom state',
  render: 'left to a re-render',
  snapshot: 'passed as an immutable snapshot',
};

function CompilerTab({c}) {
  const files = Devtools.listCompiled();
  const {Text, View} = rn();
  const lists = Devtools.getEvents().filter(e => e.type === 'list:values');
  return h(
    View,
    null,
    lists.length > 0 ? h(Text, {style: {color: c.accent, fontSize: 12}}, 'LoomList row types rendered in JS (values mode)') : null,
    lists.map(e => h(Row, {key: e.seq, c, style: {color: c.warn}}, e.type + ': ' + e.reason)),
    files.length === 0 ? h(Row, {c}, 'Nothing compiled yet (react-native-loom/babel, the reactive feature).') : null,
    files.map(f =>
      h(
        View,
        {key: f.file, style: {borderBottomWidth: 1, borderColor: c.line, paddingVertical: 4}},
        h(Text, {style: {color: c.fg, fontSize: 12, fontWeight: '600'}}, f.file),
        f.entries.map((e, i) =>
          h(
            Row,
            {key: i, c, style: e.kind === 'render' ? {color: c.warn} : null},
            (e.place || '') + '  ' + (e.component ? e.component + ': ' : '') + e.code + '  -> ' + KIND_TEXT[e.kind] + (e.reason ? ' (' + e.reason + ')' : ''),
          ),
        ),
      ),
    ),
  );
}

function SnapshotsTab({c}) {
  const [, refresh] = useState(0);
  const list = Devtools.nativeSnapshots();
  const events = Devtools.getEvents().filter(e => e.type.slice(0, 9) === 'snapshot:').slice(-10).reverse();
  const {Pressable, Text, View} = rn();
  return h(
    View,
    null,
    list == null ? h(Row, {c}, 'Snapshots are not available in this build.') : null,
    list != null
      ? h(
          Row,
          {c},
          'Last launch "' + list.lastLaunch.launchKey + '": ' + list.lastLaunch.outcome +
            ' (read ' + Math.round(list.lastLaunch.readMs) + ' ms, parse ' + Math.round(list.lastLaunch.parseMs) + ' ms)',
        )
      : null,
    list != null
      ? list.routes.map(r =>
          h(
            View,
            {key: r.route, style: {borderBottomWidth: 1, borderColor: c.line, paddingVertical: 4}},
            h(Text, {style: {color: c.fg, fontSize: 12, fontWeight: '600'}}, r.route + (r.disabled ? '  (disabled)' : '')),
            r.variants.map((v, i) =>
              h(
                Row,
                {key: i, c},
                (v.nodes != null ? v.nodes + ' nodes, ' : '') + (v.bytes != null ? Math.round(v.bytes / 1024) + ' KB, ' : '') +
                  (v.scheme != null ? (v.scheme || 'any scheme') + (v.variant ? ' / ' + v.variant : '') + ', ' + v.locale + ', ' + v.width + 'x' + v.height + ', ' : '') + 'age ' + Math.round((v.capturedAgeMs != null ? v.capturedAgeMs : v.ageMs) / 60000) + ' min, ' +
                  v.mismatches + ' mismatches' + (v.disabled ? ' (disabled)' : ''),
              ),
            ),
            h(
              View,
              {style: {flexDirection: 'row', gap: 16}},
              h(Pressable, {onPress: () => { Devtools.deleteSnapshot(r.route); refresh(n => n + 1); }}, h(Text, {style: {color: c.accent, fontSize: 11}}, 'delete')),
              h(Pressable, {onPress: () => { Devtools.disableSnapshot(r.route); refresh(n => n + 1); }}, h(Text, {style: {color: c.warn, fontSize: 11}}, 'disable route')),
            ),
          ),
        )
      : null,
    h(Text, {style: {color: c.accent, fontSize: 12, marginTop: 8}}, 'Events'),
    events.map(e => h(Row, {key: e.seq, c}, e.type.slice(9) + ' ' + JSON.stringify({...e, seq: undefined, t: undefined, type: undefined}))),
  );
}

function RendererTab({c}) {
  const n = Devtools.counters;
  const stats = Devtools.nativeCommitStats();
  const {View} = rn();
  return h(
    View,
    null,
    h(Row, {c}, 'JS commits: ' + n.commits + '   ops: ' + n.ops + '   avg ' + (n.commits > 0 ? (n.commitMs / n.commits).toFixed(2) : '0') + ' ms'),
    h(Row, {c}, 'signal re-renders: ' + n.signalRenders),
    stats != null && stats.totals != null
      ? Object.keys(stats.totals).map(k => h(Row, {key: k, c}, 'native ' + k + ': sum ' + stats.totals[k][0] + ' max ' + stats.totals[k][1] + ' n ' + stats.totals[k][2]))
      : h(Row, {c, style: {color: c.dim}}, 'Native commit stats need a build with profiling.'),
    Devtools.getEvents().filter(e => e.type === 'commit').slice(-10).reverse().map(e => h(Row, {key: e.seq, c}, 'commit  ' + e.ops + ' slots  ' + e.ms.toFixed(2) + ' ms')),
  );
}

function LoomDevOverlayImpl(props) {
  const {Pressable, ScrollView, Text, View, useColorScheme} = rn();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState(0);
  const scheme = useColorScheme();
  const c = colors(scheme);
  useStream(open);
  const bottom = props != null && typeof props.bottom === 'number' ? props.bottom : 90;
  if (!open) {
    return h(
      View,
      {pointerEvents: 'box-none', style: {position: 'absolute', right: 8, bottom}},
      h(
        Pressable,
        {onPress: () => setOpen(true), style: {backgroundColor: c.accent, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4}},
        h(Text, {style: {color: '#fff', fontSize: 11, fontWeight: '600'}}, 'Loom'),
      ),
    );
  }
  const Tab = [SignalsTab, RendersTab, CompilerTab, SnapshotsTab, RendererTab][tab];
  return h(
    View,
    {
      pointerEvents: 'box-none',
      style: {position: 'absolute', left: 6, right: 6, bottom, maxHeight: '55%', backgroundColor: c.bg, borderRadius: 10, borderWidth: 1, borderColor: c.line, padding: 8},
    },
    h(
      View,
      {style: {flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 6}},
      TABS.map((name, i) =>
        h(Pressable, {key: name, onPress: () => setTab(i)}, h(Text, {style: {color: i === tab ? c.accent : c.dim, fontSize: 12, fontWeight: '600'}}, name)),
      ),
      h(View, {style: {flex: 1}}),
      h(Pressable, {onPress: () => Devtools.clear()}, h(Text, {style: {color: c.dim, fontSize: 11}}, 'clear')),
      h(Pressable, {onPress: () => setOpen(false)}, h(Text, {style: {color: c.fg, fontSize: 14}}, 'x')),
    ),
    h(ScrollView, null, h(Tab, {c})),
  );
}

module.exports = {LoomDevOverlayImpl};
