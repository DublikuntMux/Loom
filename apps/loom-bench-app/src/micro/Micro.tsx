// Renderer microbench root (launch with `loombench://screen/micro`, iOS `-BenchScreen micro`).
//
// It replaces the whole app: no navigation, no providers, no data. Each case mounts one synthetic tree,
// changes it a few ways and unmounts it, several rounds over. Every phase is one React commit. JS logs
// `[micro] begin|js|end` lines around it; a profiling build (`-Ploom.profile=true`) logs the native
// stages between those lines (LoomWorkerProfile, LoomRendererProfile, LoomMountProfile,
// LoomDirectMountProfile). bench/micro.js launches it and makes the table.
import React, {useEffect, useLayoutEffect, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {batch, useLoomSignal} from 'react-native-loom';
import {launchConfig, log, windowStart, windowStop} from '../bench/probe';

const now = (): number => (globalThis as unknown as {performance: {now(): number}}).performance.now();

const s = StyleSheet.create({
  root: {flex: 1, backgroundColor: '#fff'},
  ready: {position: 'absolute', width: 1, height: 1},
  // views
  row: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, marginBottom: 8, backgroundColor: '#ffffff', borderRadius: 8},
  avatar: {width: 40, height: 40, borderRadius: 20, backgroundColor: '#cccccc', marginRight: 12},
  col: {flex: 1},
  wrap: {flexDirection: 'row', marginTop: 4},
  badge: {width: 24, height: 16, marginRight: 4, backgroundColor: '#3366ff', borderRadius: 4},
  badgeWide: {width: 30},
  // text
  trow: {paddingHorizontal: 16, paddingVertical: 6},
  title: {fontSize: 15, fontWeight: '600', color: '#111'},
  body: {fontSize: 13, color: '#444', marginTop: 2},
  // feed
  frow: {flexDirection: 'row', alignItems: 'center', padding: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#8883'},
  favatar: {width: 48, height: 48, borderRadius: 24, backgroundColor: '#1d9bf0'},
  fcol: {flex: 1, marginHorizontal: 10},
  meta: {flexDirection: 'row', alignItems: 'center', marginTop: 4},
  dot: {width: 8, height: 8, borderRadius: 4, marginRight: 6, backgroundColor: '#0b8043'},
  small: {fontSize: 12, color: '#666'},
  bodyAlt: {color: '#06c'},
  dotAlt: {backgroundColor: '#f4511e'},
  dotWide: {width: 12},
  button: {paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, borderWidth: 1, borderColor: '#8885'},
  // signals
  cell: {width: 24, height: 16, margin: 1, backgroundColor: '#3366ff'},
  cells: {flexDirection: 'row', flexWrap: 'wrap'},
});

const WORDS = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet', 'kilo', 'lima'];
const makeWords = (i: number, n: number) => Array.from({length: n}, (_, k) => WORDS[(i * 7 + k * 3) % WORDS.length]).join(' ');
// Built once: a row's render must not pay for making its strings.
const TITLE3 = Array.from({length: 302}, (_, i) => `#${i} ${makeWords(i, 3)}`);
const TITLE3_EDITED = TITLE3.map(t => t + ' edited');
const TITLE4 = Array.from({length: 302}, (_, i) => `#${i} ${makeWords(i, 4)}`);
const BODY = Array.from({length: 302}, (_, i) => makeWords(i, 14));
const LIKES = Array.from({length: 302}, (_, i) => `${i * 3} likes`);
const LIKES_EDITED = Array.from({length: 302}, (_, i) => `${i * 3 + 1} likes`);

// tick: 0 mount, 1 paint (opacity or colour), 2 layout (a width), 3 text.
type RowProps = {i: number; tick: number};

/** Eight views, no text: the tree of the desktop core benchmark. */
function ViewRow({i, tick}: RowProps) {
  return (
    <View style={[s.row, {opacity: tick === 1 ? 0.5 : i % 2 ? 1 : 0.9}]} testID="row">
      <View style={s.avatar} />
      <View style={s.col}>
        <View style={s.wrap}>
          <View style={[s.badge, tick === 2 ? s.badgeWide : null]} />
          <View style={s.badge} />
          <View style={s.badge} />
          <View style={s.badge} />
        </View>
      </View>
    </View>
  );
}

/** Two paragraphs per row: one line, and one that wraps. Every string is different. */
function TextRow({i, tick}: RowProps) {
  return (
    <View style={s.trow}>
      <Text style={s.title} numberOfLines={1}>{tick === 3 ? TITLE3_EDITED[i] : TITLE3[i]}</Text>
      <Text style={[s.body, tick === 1 ? s.bodyAlt : null]}>{BODY[i + 1]}</Text>
    </View>
  );
}

/** A list row as apps write them: avatar, two texts, a meta line, a button. */
function FeedRow({i, tick}: RowProps) {
  return (
    <View style={s.frow}>
      <View style={s.favatar} />
      <View style={s.fcol}>
        <Text style={s.title} numberOfLines={1}>{TITLE4[i]}</Text>
        <Text style={s.body} numberOfLines={2}>{BODY[i + 1]}</Text>
        <View style={s.meta}>
          <View style={[s.dot, tick === 1 ? s.dotAlt : null, tick === 2 ? s.dotWide : null]} />
          <Text style={s.small}>{tick === 3 ? LIKES_EDITED[i] : LIKES[i]}</Text>
        </View>
      </View>
      <View style={s.button}>
        <Text style={s.small}>Like</Text>
      </View>
    </View>
  );
}

type Writer = {write(value: number): void};
const signalWriter: {current: Writer | null} = {current: null};

/** One native signal bound to the opacity of every cell: a write is the paint-only lane, with no React commit. */
function SignalCells({count}: {count: number}) {
  const o = useLoomSignal(1, {native: true});
  useEffect(() => {
    signalWriter.current = {
      write(value: number) {
        batch(() => {
          o.value = value;
        });
      },
    };
    return () => {
      signalWriter.current = null;
    };
  }, [o]);
  const cells = [];
  for (let i = 0; i < count; i++) {
    cells.push(<View key={i} style={[s.cell, {opacity: o as unknown as number}]} />);
  }
  return <View style={s.cells}>{cells}</View>;
}

type Case = {
  name: string;
  rows: number;
  phases: string[];
  render(tick: number, rows: number): React.ReactNode;
};

const list = (Row: (p: RowProps) => React.ReactElement, tick: number, rows: number) => {
  const out = [];
  for (let i = 0; i < rows; i++) {
    out.push(<Row key={i} i={i} tick={tick} />);
  }
  return out;
};

const CASES: Case[] = [
  {name: 'views', rows: 300, phases: ['mount', 'paint', 'layout', 'unmount'], render: (tick, rows) => list(ViewRow, tick, rows)},
  {name: 'text', rows: 300, phases: ['mount', 'paint', 'text', 'unmount'], render: (tick, rows) => list(TextRow, tick, rows)},
  {name: 'feed', rows: 150, phases: ['mount', 'paint', 'layout', 'text', 'unmount'], render: (tick, rows) => list(FeedRow, tick, rows)},
  // Loom only: a native signal has no stock equivalent (stock's stub signal is a plain object, which Fabric rejects
  // as an opacity). React state updates are compared with signals by the signals-cost suite instead.
  ...(launchConfig.loom === false
    ? []
    : [{name: 'signal', rows: 300, phases: ['mount', 'write', 'write', 'write', 'write', 'write', 'unmount'], render: (_tick: number, rows: number) => <SignalCells count={rows} />}]),
];

const TICK: Record<string, number> = {mount: 0, paint: 1, layout: 2, text: 3, write: 0};
const ROUNDS = 8;
const WARM = launchConfig.screen?.startsWith('micro-warm') ?? false;
// `micro:<case>,<case>` or `micro-warm:<case>`: only those cases.
const ONLY = launchConfig.screen?.split(':')[1]?.split(',');

type Step = {id: number; caseIndex: number; tick: number; shown: boolean};

let renderStart = 0;
let renderedId = -1;
let committed: ((ms: number) => void) | null = null;

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

type ProfileGlobals = {
  __loomProfile?: () => {js: unknown; native: unknown};
  nativeFabricUIManager?: {loomSettings?: Record<string, unknown>; loomCommitStats?: () => unknown};
};

export function Micro() {
  const [step, setStep] = useState<Step>({id: 0, caseIndex: 0, tick: 0, shown: false});

  if (renderedId !== step.id) {
    renderedId = step.id;
    renderStart = now();
  }
  useLayoutEffect(() => {
    // Mutations and the `loomCommit` call are done by now (the commit's own layout phase runs after them).
    const done = committed;
    committed = null;
    done?.(now() - renderStart);
  }, [step]);

  useEffect(() => {
    let cancelled = false;
    let id = 0;
    const g = globalThis as ProfileGlobals;
    const commit = (next: Omit<Step, 'id'>) =>
      new Promise<number>(resolve => {
        committed = resolve;
        setStep({...next, id: ++id});
      });
    const settings = () => {
      const all = g.nativeFabricUIManager?.loomSettings;
      const out: Record<string, unknown> = {};
      for (const name of ['jsRenderer', 'jsFold', 'profileWorker', 'inlineCommits', 'earlyCreate', 'computeAhead', 'parallelText', 'snapshot']) {
        try {
          out[name] = all?.[name];
        } catch {}
      }
      return JSON.stringify(out);
    };
    // The writer's own numbers exist only when LoomBuffer loaded after the binding; the native ones always do.
    const takeProfile = () => {
      if (g.__loomProfile) {
        return g.__loomProfile();
      }
      const stats = g.nativeFabricUIManager?.loomCommitStats;
      return stats ? {js: null, native: stats()} : null;
    };
    (async () => {
      log('[micro] started');
      // The native splash (react-native-bootsplash) stays up until JS hides it, and on Android 12+ it holds
      // back every draw of the app. The app's screens hide it when ready; this root replaces them, so it does.
      try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        await require('react-native-bootsplash').hide({fade: false});
      } catch {}
      await sleep(1500);
      log(`[micro] settings ${settings()}`);
      for (let caseIndex = 0; caseIndex < CASES.length && !cancelled; caseIndex++) {
        const c = CASES[caseIndex];
        if (ONLY && !ONLY.includes(c.name)) {
          continue;
        }
        for (let round = 0; round < ROUNDS && !cancelled; round++) {
          let write = 0;
          for (const phase of c.phases) {
            const label = `${c.name} ${round} ${phase}`;
            takeProfile(); // drop what the wait before this phase recorded
            if (WARM) {
              // After the idle wait the CPU is at a low frequency and the JS thread may wake on a slow core. Spin
              // first, so the phase measures the work and not the ramp-up (`micro` without `-warm` keeps the idle start).
              const until = now() + 60;
              while (now() < until) {}
            }
            log(`[micro] begin ${label}`);
            // Per-thread CPU of the phase (the native probe's window): the UI thread's mount work on iOS.
            windowStart(label);
            let jsMs: number;
            if (phase === 'write') {
              const start = now();
              signalWriter.current?.write(0.3 + 0.1 * (write++ % 5));
              jsMs = now() - start;
            } else {
              jsMs = await commit({caseIndex, tick: TICK[phase] ?? 0, shown: phase !== 'unmount'});
            }
            // The worker and the UI thread finish on their own time: wait before closing the phase.
            await sleep(phase === 'mount' ? 700 : 350);
            windowStop(label);
            const profile = takeProfile();
            log(`[micro] js ${label} ${JSON.stringify({rows: c.rows, jsMs, profile})}`);
            log(`[micro] end ${label}`);
          }
        }
      }
      log('[micro] done');
    })().catch(error => {
      log(`[micro] failed ${String(error && (error as Error).stack ? (error as Error).stack : error)}`);
      log('[micro] done');
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const c = CASES[step.caseIndex];
  return (
    <View style={s.root}>
      {/* The native probe searches the whole view tree before every frame until it finds the views it was armed
          for (the launch screen, and `home` from App.tsx's module scope). Give it both so it stops. */}
      <View nativeID={`bench-ready:${launchConfig.screen}`} style={s.ready} collapsable={false} />
      <View nativeID="bench-ready:home" style={s.ready} collapsable={false} />
      {step.shown ? c.render(step.tick, c.rows) : null}
    </View>
  );
}
