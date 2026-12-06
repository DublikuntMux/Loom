// Mount-cost micro bench (bench app only): creating and first-reading reactive state on Hermes.
import React, {useEffect, useLayoutEffect, useState} from 'react';
import {Text, View} from 'react-native';
import {observable, autorun} from 'mobx';
import {createStore, effect, signal, useLoomSignal} from 'react-native-loom';
import {Screen, useScreenReady} from '../components/common';

const N = 2000;
const REPS = 7;

function makeData(n: number) {
  const items = [];
  for (let i = 0; i < n; i++) {
    items.push({
      id: i,
      name: 'item ' + i,
      price: i * 1.5,
      qty: i % 7,
      tags: ['a' + i, 'b' + i, 'c' + i],
      meta: {a: i, b: 'x' + i, c: {d: i, e: i + 1}},
    });
  }
  return {items};
}

function walk(v: any): number {
  let s = 0;
  if (v !== null && typeof v === 'object') {
    const keys = Object.keys(v);
    for (let i = 0; i < keys.length; i++) {
      s += walk(v[keys[i]]);
    }
  } else {
    s += 1;
  }
  return s;
}

function median(a: number[]) {
  const b = a.slice().sort((x, y) => x - y);
  return b[b.length >> 1];
}

function time(fn: () => void) {
  const t = performance.now();
  fn();
  return performance.now() - t;
}

function bench(name: string, fn: () => void) {
  fn();
  const s: number[] = [];
  for (let i = 0; i < REPS; i++) {
    s.push(time(fn));
  }
  return {name, ms: median(s)};
}

function runCreate() {
  const out = [];
  const leaves = walk(makeData(N));
  out.push({name: 'leaf values per case', ms: leaves});
  out.push(bench('plain objects (baseline)', () => void makeData(N)));
  out.push(
    bench('loom: ' + N * 6 + ' flat signals', () => {
      const a = [];
      for (let i = 0; i < N * 6; i++) {
        a.push(signal(i));
      }
    }),
  );
  out.push(bench('loom: createStore (no read)', () => void createStore(makeData(N))));
  out.push(
    bench('loom: createStore + read all in effect', () => {
      const st = createStore(makeData(N));
      const stop = effect(() => void walk(st));
      stop();
    }),
  );
  out.push(bench('mobx: observable deep (no read)', () => void observable(makeData(N))));
  out.push(
    bench('mobx: observable deep + read all in autorun', () => {
      const st = observable(makeData(N));
      const stop = autorun(() => void walk(st));
      stop();
    }),
  );
  return out;
}


// Candidate shapes for a cheaper signal (creation only; not the renderer's).
const WM = new WeakMap();
const TP = Symbol.toPrimitive;
function nodeLike(initial: any) {
  return {value: initial, version: 0, subs: null, subsTail: null, subCount: 0, linkEpoch: 0, state: 0, nativeGroup: null, jsGroup: null};
}
function curSignal(initial: any) {
  const node: any = nodeLike(initial);
  const source: any = {
    get value() { return node.value; },
    set value(v) { node.value = v; },
    peek() { return node.value; },
    subscribe(l: any) { return l; },
    [TP]() { return node.value; },
  };
  WM.set(source, node);
  return source;
}
function noMapSignal(initial: any) {
  const node: any = nodeLike(initial);
  const source: any = {
    get value() { return node.value; },
    set value(v) { node.value = v; },
    peek() { return node.value; },
    subscribe(l: any) { return l; },
    [TP]() { return node.value; },
  };
  source.node = node;
  return source;
}
function Sig(this: any, initial: any) {
  this.v = initial; this.version = 0; this.subs = null; this.subsTail = null; this.subCount = 0;
  this.linkEpoch = 0; this.state = 0; this.nativeGroup = null; this.jsGroup = null;
}
Object.defineProperty(Sig.prototype, 'value', {get() { return this.v; }, set(x) { this.v = x; }});
Sig.prototype.peek = function () { return this.v; };
Sig.prototype.subscribe = function (l: any) { return l; };
(Sig.prototype as any)[TP] = function () { return this.v; };

function runShapes() {
  const M = N * 6;
  const out: any[] = [];
  const mk = (name: string, f: (i: number) => any) =>
    out.push(bench(name, () => { const a = []; for (let i = 0; i < M; i++) a.push(f(i)); }));
  mk('shape: plain {value}', i => ({value: i}));
  mk('shape: node + accessor object + WeakMap (today)', curSignal);
  mk('shape: same, no WeakMap', noMapSignal);
  mk('shape: prototype class, one object', i => new (Sig as any)(i));
  mk('loom signal()', i => signal(i));
  mk('mobx observable.box', i => observable.box(i));
  return out;
}

const ROWS = 300;
type Item = {id: number; name: string; price: number; qty: number; a: number; b: string};
const items: Item[] = [];
for (let i = 0; i < ROWS; i++) items.push({id: i, name: 'item ' + i, price: i * 1.5, qty: i % 7, a: i, b: 'x' + i});

function RowState({it}: {it: Item}) {
  const [name] = useState(it.name);
  const [price] = useState(it.price);
  const [qty] = useState(it.qty);
  const [a] = useState(it.a);
  const [b] = useState(it.b);
  const [id] = useState(it.id);
  return (
    <View>
      <Text>{name}</Text><Text>{price}</Text><Text>{qty}</Text><Text>{a}</Text><Text>{b}</Text><Text>{id}</Text>
    </View>
  );
}
function RowSignal({it}: {it: Item}) {
  const name = useLoomSignal(it.name);
  const price = useLoomSignal(it.price);
  const qty = useLoomSignal(it.qty);
  const a = useLoomSignal(it.a);
  const b = useLoomSignal(it.b);
  const id = useLoomSignal(it.id);
  return (
    <View>
      <Text>{name.value}</Text><Text>{price.value}</Text><Text>{qty.value}</Text><Text>{a.value}</Text><Text>{b.value}</Text><Text>{id.value}</Text>
    </View>
  );
}
function RowHooks({it}: {it: Item}) {
  useLoomSignal(it.name);
  useLoomSignal(it.price);
  useLoomSignal(it.qty);
  useLoomSignal(it.a);
  useLoomSignal(it.b);
  useLoomSignal(it.id);
  return (
    <View>
      <Text>{it.name}</Text><Text>{it.price}</Text><Text>{it.qty}</Text><Text>{it.a}</Text><Text>{it.b}</Text><Text>{it.id}</Text>
    </View>
  );
}
function RowNative({it}: {it: Item}) {
  const name = useLoomSignal(it.name, {native: true});
  const price = useLoomSignal(it.price, {native: true});
  const qty = useLoomSignal(it.qty, {native: true});
  const a = useLoomSignal(it.a, {native: true});
  const b = useLoomSignal(it.b, {native: true});
  const id = useLoomSignal(it.id, {native: true});
  return (
    <View>
      <Text>{name.value}</Text><Text>{price.value}</Text><Text>{qty.value}</Text><Text>{a.value}</Text><Text>{b.value}</Text><Text>{id.value}</Text>
    </View>
  );
}
function RowDerive({it}: {it: Item}) {
  const name = useLoomSignal(it.name);
  const price = useLoomSignal(it.price);
  const qty = useLoomSignal(it.qty);
  const a = useLoomSignal(it.a);
  const b = useLoomSignal(it.b);
  const id = useLoomSignal(it.id);
  return (
    <View>
      <Text>{name.value + '!'}</Text><Text>{price.value * 2}</Text><Text>{qty.value + 1}</Text><Text>{a.value * 3}</Text><Text>{b.value + '?'}</Text><Text>{id.value + 10}</Text>
    </View>
  );
}
function RowOneBound({it}: {it: Item}) {
  const name = useLoomSignal(it.name);
  return (
    <View>
      <Text>{name.value}</Text><Text>{it.price}</Text><Text>{it.qty}</Text><Text>{it.a}</Text><Text>{it.b}</Text><Text>{it.id}</Text>
    </View>
  );
}
const store = createStore({items: items.map(x => ({...x}))});
function RowStore({it}: {it: Item}) {
  return (
    <View>
      <Text>{it.name}</Text><Text>{it.price}</Text><Text>{it.qty}</Text><Text>{it.a}</Text><Text>{it.b}</Text><Text>{it.id}</Text>
    </View>
  );
}
function RowPlain({it}: {it: Item}) {
  return (
    <View>
      <Text>{it.name}</Text><Text>{it.price}</Text><Text>{it.qty}</Text><Text>{it.a}</Text><Text>{it.b}</Text><Text>{it.id}</Text>
    </View>
  );
}

const ARMS: Record<string, (p: {it: Item}) => any> = {
  'react: 6 useState per row': RowState,
  'react: plain props (no state)': RowPlain,
  'loom: 6 signals, static text': RowHooks,
  'loom: 1 bound text of 6': RowOneBound,
  'loom: 6 derived texts per row': RowDerive,
  'loom: 6 native signals per row': RowNative,
  'loom: 6 useLoomSignal per row': RowSignal,
  'loom: store item fields': RowStore,
};

let t0 = 0;
let done: (() => void) | null = null;
function Probe() {
  useLayoutEffect(() => {
    const d = performance.now() - t0;
    (Probe as any).last = d;
    done && done();
  }, []);
  return null;
}

function Harness({arm, show}: {arm: string; show: boolean}) {
  const Row = ARMS[arm];
  const list = arm.startsWith('loom: store') ? store.items : items;
  if (!show) return null;
  return (
    <View>
      {list.map((it: Item) => <Row key={it.id} it={it} />)}
      <Probe />
    </View>
  );
}

export function MountBenchScreen() {
  const [rows, setRows] = useState<{name: string; ms: number}[] | null>(null);
  const [state, setState] = useState<{arm: string; show: boolean}>({arm: Object.keys(ARMS)[0], show: false});
  useEffect(() => {
    const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
    (async () => {
      await wait(1500);
      const out: {name: string; ms: number}[] = [];
      out.push(...runShapes());
      out.push(...runCreate());
      for (const arm of Object.keys(ARMS)) {
        const s: number[] = [];
        for (let i = 0; i < REPS + 1; i++) {
          await new Promise<void>(r => {
            done = r;
            t0 = performance.now();
            setState({arm, show: true});
          });
          s.push((Probe as any).last);
          setState({arm, show: false});
          await wait(600);
        }
        s.shift();
        out.push({name: 'mount ' + ROWS + ' rows x6 values, ' + arm, ms: median(s)});
      }
      for (const x of out) console.log('[mountbench] ' + x.name + ' = ' + x.ms.toFixed(2));
      setRows(out);
    })();
  }, []);
  useScreenReady('mount-bench', rows !== null);
  return (
    <Screen>
      {rows === null ? (
        <>
          <Text>running…</Text>
          <Harness arm={state.arm} show={state.show} />
        </>
      ) : (
        rows.map(r => (
          <Text key={r.name}>{r.name}: {r.ms.toFixed(1)}</Text>
        ))
      )}
    </Screen>
  );
}

function MountLoop({arm}: {arm: string}) {
  const [state, setState] = useState(false);
  const [res, setRes] = useState<number | null>(null);
  useEffect(() => {
    const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
    (async () => {
      await wait(1500);
      const s: number[] = [];
      const idle: number[] = [];
      for (let i = 0; i < 25; i++) {
        await new Promise<void>(r => {
          done = r;
          t0 = performance.now();
          setState(true);
        });
        s.push((Probe as any).last);
        await wait(0);
        idle.push(performance.now() - t0);
        setState(false);
        await wait(300);
      }
      s.shift();
      idle.shift();
      const m = median(s);
      console.log('[mountbench] LOOP ' + arm + ' median ' + m.toFixed(1) + ' idle ' + median(idle).toFixed(1) + ' all ' + s.map(x => x.toFixed(0)).join(','));
      setRes(m);
    })();
  }, [arm]);
  useScreenReady('mount-loop', res !== null);
  return (
    <Screen>
      <Text>{res === null ? 'running…' : arm + ' ' + res.toFixed(1)}</Text>
      <Harness arm={arm} show={state} />
    </Screen>
  );
}
export const MountSignalLoop = () => <MountLoop arm="loom: 6 useLoomSignal per row" />;
export const MountStateLoop = () => <MountLoop arm="react: 6 useState per row" />;
export const MountHooksLoop = () => <MountLoop arm="loom: 6 signals, static text" />;
export const MountOneLoop = () => <MountLoop arm="loom: 1 bound text of 6" />;
export const MountPlainLoop = () => <MountLoop arm="react: plain props (no state)" />;
export const MountNativeLoop = () => <MountLoop arm="loom: 6 native signals per row" />;
export const MountDeriveLoop = () => <MountLoop arm="loom: 6 derived texts per row" />;

export const MountNoTrackLoop = () => {
  (global as any).__LOOM_NO_TRACK = true;
  return <MountLoop arm="loom: 6 useLoomSignal per row" />;
};
