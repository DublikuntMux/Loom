// signals-cost: the same visible change driven by React state and by Loom signals, so the cost of each
// can be compared (see bench/signals-cost.js). A case renders one component per arm; the controller
// writes a new value once per frame inside a native probe window, so the numbers that matter (JS thread
// CPU, UI thread CPU, frames) are measured natively around the writes and nothing else.
//
//   react   useState
//   loom    useLoomSignal, bound by the renderer (JS commit)
//   native  useLoomSignal(.., {native: true}): the value goes to the native signal table
import React, {memo, useEffect, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {batch, useLoomSignal} from 'react-native-loom';
import {Screen, useScreenReady} from '../components/common';
import {registerController} from '../bench/bridge';
import {log, windowStart, windowStop} from '../bench/probe';

type Arm = 'react' | 'loom' | 'native' | 'idle' | 'loomburn';
type Case = 'leaf' | 'siblings50' | 'list200' | 'style' | 'parent';

/** The active case component registers how to write value `i`. */
let write: ((i: number) => void) | null = null;
// The component's own render count, to confirm Loom skips renders React needs.
const renders = {count: 0};

const styles = StyleSheet.create({
  box: {padding: 8, gap: 4},
  text: {fontSize: 16, color: '#111'},
  sibling: {flexDirection: 'row', height: 14, backgroundColor: '#8881'},
  siblingText: {fontSize: 9, color: '#555'},
  row: {height: 18, flexDirection: 'row', gap: 6},
  rowText: {fontSize: 10, color: '#222'},
  swatch: {height: 24, backgroundColor: '#3366ff'},
});

const SIBLINGS = Array.from({length: 50}, (_, i) => i);

// ---- leaf: one Text and nothing else (the worst case for Loom) ----------------------------------

function LeafReact() {
  const [n, setN] = useState(0);
  renders.count++;
  write = setN;
  return <Text style={styles.text}>{String(n)}</Text>;
}

function LeafLoom({native}: {native: boolean}) {
  const n = useLoomSignal(0, {native});
  renders.count++;
  write = i => {
    n.value = i;
  };
  return <Text style={styles.text}>{n}</Text>;
}

// ---- siblings50: a counter in a component with 50 host siblings ---------------------------------

const Siblings = memo(function Siblings() {
  return (
    <>
      {SIBLINGS.map(i => (
        <View key={i} style={styles.sibling}>
          <Text style={styles.siblingText}>{`sibling ${i}`}</Text>
        </View>
      ))}
    </>
  );
});

function SiblingsReact() {
  const [n, setN] = useState(0);
  renders.count++;
  write = setN;
  return (
    <View style={styles.box}>
      <Text style={styles.text}>{String(n)}</Text>
      {SIBLINGS.map(i => (
        <View key={i} style={styles.sibling}>
          <Text style={styles.siblingText}>{`sibling ${i}`}</Text>
        </View>
      ))}
    </View>
  );
}

function SiblingsLoom({native}: {native: boolean}) {
  const n = useLoomSignal(0, {native});
  renders.count++;
  write = i => {
    n.value = i;
  };
  return (
    <View style={styles.box}>
      <Text style={styles.text}>{n}</Text>
      {SIBLINGS.map(i => (
        <View key={i} style={styles.sibling}>
          <Text style={styles.siblingText}>{`sibling ${i}`}</Text>
        </View>
      ))}
    </View>
  );
}

// ---- list200: a value shown in 200 rows ---------------------------------------------------------

const ROWS = Array.from({length: 200}, (_, i) => i);

const RowReact = memo(function RowReact({i, value}: {i: number; value: number}) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowText}>{`row ${i}`}</Text>
      <Text style={styles.rowText}>{String(value)}</Text>
    </View>
  );
});

function ListReact() {
  const [n, setN] = useState(0);
  renders.count++;
  write = setN;
  return (
    <View>
      {ROWS.map(i => (
        <RowReact key={i} i={i} value={n} />
      ))}
    </View>
  );
}

const RowLoom = memo(function RowLoom({i, value}: {i: number; value: {value: number}}) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowText}>{`row ${i}`}</Text>
      <Text style={styles.rowText}>{value as never}</Text>
    </View>
  );
});

function ListLoom({native}: {native: boolean}) {
  const n = useLoomSignal(0, {native});
  renders.count++;
  write = i => {
    n.value = i;
  };
  return (
    <View>
      {ROWS.map(i => (
        <RowLoom key={i} i={i} value={n} />
      ))}
    </View>
  );
}

// ---- style: opacity and width of one view -------------------------------------------------------

const opacityOf = (i: number) => 0.3 + 0.7 * ((i % 10) / 10);
const widthOf = (i: number) => 40 + (i % 10) * 20;

function StyleReact() {
  const [s, setS] = useState({o: 1, w: 40});
  renders.count++;
  write = i => setS({o: opacityOf(i), w: widthOf(i)});
  return <View style={[styles.swatch, {opacity: s.o, width: s.w}]} />;
}

function StyleLoom({native}: {native: boolean}) {
  const o = useLoomSignal(1, {native});
  const w = useLoomSignal(40, {native});
  renders.count++;
  write = i => {
    batch(() => {
      o.value = opacityOf(i);
      w.value = widthOf(i);
    });
  };
  return <View style={[styles.swatch, {opacity: o.value, width: w.value}]} />;
}

// ---- parent: the parent re-renders for its own reasons while a child shows the value ------------

const ChildReact = memo(function ChildReact({value}: {value: number}) {
  return (
    <View style={styles.sibling}>
      <Text style={styles.text}>{String(value)}</Text>
    </View>
  );
});

function ParentReact() {
  const [state, setState] = useState({tick: 0, value: 0});
  renders.count++;
  write = i => setState({tick: i, value: i}); // one render: the tick and the value change together
  return (
    <View style={styles.box}>
      <Text style={styles.siblingText}>{`parent tick ${state.tick}`}</Text>
      <ChildReact value={state.value} />
    </View>
  );
}

const ChildLoom = memo(function ChildLoom({value}: {value: {value: number}}) {
  return (
    <View style={styles.sibling}>
      <Text style={styles.text}>{value as never}</Text>
    </View>
  );
});

function ParentLoom({native}: {native: boolean}) {
  const [tick, setTick] = useState(0);
  const value = useLoomSignal(0, {native});
  renders.count++;
  write = i => {
    setTick(i); // the parent's own reason to render
    value.value = i;
  };
  return (
    <View style={styles.box}>
      <Text style={styles.siblingText}>{`parent tick ${tick}`}</Text>
      <ChildLoom value={value} />
    </View>
  );
}

// ---------------------------------------------------------------------------------------------

function CaseView({id, arm}: {id: Case; arm: Arm}) {
  const native = arm === 'native';
  const react = arm === 'react' || arm === 'idle';
  switch (id) {
    case 'leaf':
      return react ? <LeafReact /> : <LeafLoom native={native} />;
    case 'siblings50':
      return react ? <SiblingsReact /> : <SiblingsLoom native={native} />;
    case 'list200':
      return react ? <ListReact /> : <ListLoom native={native} />;
    case 'style':
      return react ? <StyleReact /> : <StyleLoom native={native} />;
    default:
      return react ? <ParentReact /> : <ParentLoom native={native} />;
  }
}

const settle = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

type HermesStats = Record<string, number>;
const hermes = () => (globalThis as {HermesInternal?: {getInstrumentedStats?: () => HermesStats}}).HermesInternal?.getInstrumentedStats?.() ?? {};

/** Stats after a full collection when the engine exposes `gc` (retained bytes, not noise from garbage). */
const hermesAfterGc = () => {
  (globalThis as {gc?: () => void}).gc?.();
  return hermes();
};
const gcAvailable = typeof (globalThis as {gc?: unknown}).gc === 'function';

const BOUND_VIEWS: Record<Case, number> = {leaf: 1, siblings50: 1, list200: 200, style: 1, parent: 1};

export function SignalsCostScreen() {
  const [active, setActive] = useState<{id: Case; arm: Arm} | null>(null);
  useScreenReady('signals-cost', true);

  useEffect(
    () =>
      registerController('signalsCost', {
        /** Retained bytes per object of the signal core's parts, after a full GC (Loom builds only). */
        heapParts: async () => {
          // eslint-disable-next-line @typescript-eslint/no-var-requires
          const core = require('react-native-loom/internals').LoomSignals;
          const N = 2000;
          const measure = (make: () => unknown) => {
            const keep: unknown[] = new Array(N);
            const before = hermesAfterGc().js_allocatedBytes ?? 0;
            for (let i = 0; i < N; i++) {
              keep[i] = make();
            }
            const after = hermesAfterGc().js_allocatedBytes ?? 0;
            keep.length = 0;
            return Math.round((after - before) / N);
          };
          const shared = core.signal(0);
          const parts: Record<string, number> = {
            emptyObject: measure(() => ({})),
            signal: measure(() => core.signal(0)),
            signalNamed: measure(() => core.signal(0, {name: 'x'})),
            computed: measure(() => core.computed(() => shared.value + 1, {name: 'c'})),
            boundListener: measure(() => core.subscribeBound(shared, () => {})),
            subscribe: measure(() => shared.subscribe(() => {})),
          };
          log(`[bench] sigparts ${JSON.stringify(parts)}`);
        },
        /** Mounts one arm of a case, writes a new value once per frame `frames` times inside a native window. */
        run: async (id: Case, arm: Arm, frames: number, pass = '') => {
          const label = `sc-${id}-${arm}${pass}`;
          write = null;
          const before = hermesAfterGc();
          setActive({id, arm});
          await settle(700);
          const mounted = hermesAfterGc();
          renders.count = 0;
          const start = hermes();
          windowStart(label);
          for (let i = 1; i <= frames; i++) {
            if (arm !== 'idle') {
              (write as ((i: number) => void) | null)?.(i);
              if (arm === 'loomburn') {
                // Control: the Loom write plus as much JS thread work as React state costs, to see whether the UI
                // thread's CPU time follows the CPU clock the JS thread's load keeps up (same cycles, fewer ms).
                const until = Date.now() + 3.5;
                while (Date.now() < until) {
                  // spin
                }
              }
            }
            await nextFrame();
          }
          windowStop(label);
          const end = hermes();
          log(
            `[bench] sigcost ${JSON.stringify({
              case: id,
              arm: arm + pass,
              frames,
              renders: renders.count,
              allocPerWrite: ((end.js_totalAllocatedBytes ?? 0) - (start.js_totalAllocatedBytes ?? 0)) / frames,
              heapPerBoundView: ((mounted.js_allocatedBytes ?? 0) - (before.js_allocatedBytes ?? 0)) / BOUND_VIEWS[id],
              mountAllocPerBoundView: ((mounted.js_totalAllocatedBytes ?? 0) - (before.js_totalAllocatedBytes ?? 0)) / BOUND_VIEWS[id],
              gcAvailable,
              gcs: (end.js_numGCs ?? 0) - (start.js_numGCs ?? 0),
            })}`,
          );
          setActive(null);
          await settle(300);
        },
      }),
    [],
  );

  return (
    <Screen>
      <View style={styles.box}>{active ? <CaseView id={active.id} arm={active.arm} /> : null}</View>
    </Screen>
  );
}
