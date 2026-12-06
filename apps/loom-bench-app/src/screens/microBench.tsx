// Micro bench (bench app only): the cost of the primitives the signal core is built from, on Hermes.
import React, {useEffect, useState} from 'react';
import {Text} from 'react-native';
import * as Loom from 'react-native-loom';
import {batch, computed, effect, signal} from 'react-native-loom';

const __loom = (Loom as any).__loom;

const derive = (typeof __loom === "undefined" ? ({} as any) : (__loom as any)).derive;
import {Screen, useScreenReady} from '../components/common';

const REPS = 5;
const N = 12000;

function median(a: number[]) {
  const b = a.slice().sort((x, y) => x - y);
  return b[b.length >> 1];
}
function bench(fn: () => void) {
  fn();
  const s: number[] = [];
  for (let i = 0; i < REPS; i++) {
    const t = performance.now();
    fn();
    s.push(performance.now() - t);
  }
  return median(s);
}

const protoA: any = {
  get value() { return this.v; },
  set value(x: any) { this.v = x; },
  peek() { return this.v; },
};

class Node10 {
  v: any; version = 0; subs: any = null; subsTail: any = null; subCount = 0; linkEpoch = 0; state = 0; nativeGroup: any = null; jsGroup: any = null; jsSolo: any = null;
  constructor(v: any) { this.v = v; }
}
function Node10F(this: any, v: any) {
  this.v = v; this.version = 0; this.subs = null; this.subsTail = null; this.subCount = 0; this.linkEpoch = 0; this.state = 0; this.nativeGroup = null; this.jsGroup = null; this.jsSolo = null;
}
Object.defineProperty(Node10F.prototype, 'value', {get() { return this.v; }, set(x) { this.v = x; }});
function Node18F(this: any, v: any) {
  this.v = v; this.version = 0; this.subs = null; this.subsTail = null; this.subCount = 0; this.linkEpoch = 0; this.state = 0; this.fn = undefined;
  this.deps = null; this.depsTail = null; this.epoch = 0; this.derived = false; this.error = null; this.computing = false; this.seed = null; this.signalId = 0; this.name = undefined; this.x = null;
}
Object.defineProperty(Node18F.prototype, 'value', {get() { return this.v; }, set(x) { this.v = x; }});
function Node5F(this: any, v: any) {
  this.v = v; this.version = 0; this.subs = null; this.subsTail = null; this.state = 0;
}

const lit10 = (v: any) => ({v, version: 0, subs: null, subsTail: null, subCount: 0, linkEpoch: 0, state: 0, nativeGroup: null, jsGroup: null, jsSolo: null});
const lit18 = (v: any) => ({v, version: 0, subs: null, subsTail: null, subCount: 0, linkEpoch: 0, state: 0, fn: undefined, deps: null, depsTail: null, epoch: 0, derived: false, error: null, computing: false, seed: null, signalId: 0, name: undefined, x: null});
const protoLit10 = (v: any) => ({__proto__: protoA, v, version: 0, subs: null, subsTail: null, subCount: 0, linkEpoch: 0, state: 0, nativeGroup: null, jsGroup: null, jsSolo: null} as any);
const createAssign10 = (v: any) => { const o = Object.create(protoA); o.v = v; o.version = 0; o.subs = null; o.subsTail = null; o.subCount = 0; o.linkEpoch = 0; o.state = 0; o.nativeGroup = null; o.jsGroup = null; o.jsSolo = null; return o; };
const link7 = (d: any, s: any) => ({dep: d, sub: s, prevSub: null, nextSub: null, nextDep: null, version: 0, at: 0});
function Link7F(this: any, d: any, s: any) { this.dep = d; this.sub = s; this.prevSub = null; this.nextSub = null; this.nextDep = null; this.version = 0; this.at = 0; }

// The renderer's hot objects, as built today (a constructor, then more fields assigned) against one literal.
const instProto: any = {get node() { return this._node; }};
function BlockInst(this: any, tag: number, type: any, props: any, handle: any, container: any) {
  this.nativeTag = tag; this.type = type; this.currentProps = props; this.propCount = 0; this.internalInstanceHandle = handle; this.placed = false;
  this.hidden = false; this.children = null; this.publicInstance = null; this.container = container; this._node = null;
}
BlockInst.prototype = instProto;
const blockCtor = (i: number) => {
  const o: any = new (BlockInst as any)(i, 'T', null, null, 1);
  o.block = 1; o.values = null; o.holes = []; o.propCounts = []; o.props = []; o.pseudo = null; o.instances = []; o.refs = null; o.texts = null; o.table = null; o.tags = null;
  return o;
};
const blockLit = (i: number) => ({
  __proto__: instProto, nativeTag: i, type: 'T', currentProps: null, propCount: 0, internalInstanceHandle: null, placed: false, hidden: false, children: null,
  publicInstance: null, container: 1, _node: null,
  block: 1, values: null, holes: [], propCounts: [], props: [], pseudo: null, instances: [], refs: null, texts: null, table: null, tags: null,
} as any);
function TextInst(this: any, tag: number, text: string, handle: any, container: any) {
  this.nativeTag = tag; this.text = text; this.internalInstanceHandle = handle; this.placed = false; this.hidden = false; this.publicInstance = null; this.container = container; this._node = null;
}
const textCtor = (i: number) => new (TextInst as any)(i, 'x', null, 1);
const textLit = (i: number) => ({nativeTag: i, text: 'x', internalInstanceHandle: null, placed: false, hidden: false, publicInstance: null, container: 1, _node: null});
const textCtorThenAssign = (i: number) => { const o: any = new (TextInst as any)(i, 'x', null, 1); o.hostType = 'S'; o.signalText = true; o.bindings = [1]; return o; };
const textLitFull = (i: number) => ({nativeTag: i, text: 'x', internalInstanceHandle: null, placed: false, hidden: false, publicInstance: null, container: 1, _node: null, hostType: 'S', signalText: true, bindings: [1]});
const sigProto: any = {get value() { return this.node.v; }, set value(x: any) { this.node.v = x; }, peek() { return this.node.v; }};
const mergedLit = (v: any) => ({__proto__: protoA, v, version: 0, subs: null, subsTail: null, subCount: 0, linkEpoch: 0, state: 0, fn: undefined, deps: null, depsTail: null, epoch: 0, derived: false, error: null, computing: false, seed: null, signalId: 0, name: undefined, x: null} as any);
const twoObj = (v: any) => ({__proto__: sigProto, node: lit10(v)} as any);

function isSignalLike(v: any) { return v !== null && typeof v === 'object' && v.isSig === true; }
function plainStr(v: any): string { while (isSignalLike(v)) { v = v.peek(); } return String(v); }
function fastStr(v: any): string { return typeof v === 'string' ? v : typeof v === 'number' ? '' + v : plainStr(v); }

function f_args() { return arguments.length >> 1; }
function f_fixed(a: any, b: any, c: any, d: any, e: any, f: any, g: any, h: any, i: any, j: any, k: any, l: any) { return (a === b ? 1 : 0) + (l === k ? 1 : 0) + (c === d ? 1 : 0) + (e === f ? 1 : 0) + (g === h ? 1 : 0) + (i === j ? 1 : 0); }
function f_args_read() { let s = 0; for (let i = 0; i < arguments.length; i += 2) { if (arguments[i] === arguments[i + 1]) s++; } return s; }

function cases(report: (name: string, ms: number) => void) {
  const queue: [string, () => number][] = [];
  const add = (name: string, thunk: any) => queue.push([name, thunk]);
  const keep: any[] = [];
  const make = (f: (v: any) => any) => () => { const a = []; for (let i = 0; i < N; i++) { a.push(f(i)); } keep.push(a.length); };

  add('alloc 10f: class (field initializers)', () => bench(make(v => new Node10(v))));
  add('alloc 10f: constructor function + prototype accessor', () => bench(make(v => new (Node10F as any)(v))));
  add('alloc 10f: object literal (plain)', () => bench(make(lit10)));
  add('alloc 10f: literal with __proto__', () => bench(make(protoLit10)));
  add('alloc 10f: Object.create + assigns', () => bench(make(createAssign10)));
  add('alloc 18f: constructor function', () => bench(make(v => new (Node18F as any)(v))));
  add('alloc 18f: object literal (plain)', () => bench(make(lit18)));
  add('alloc 5f: constructor function', () => bench(make(v => new (Node5F as any)(v))));
  add('shape 12k: block instance, ctor + 11 assigns (today)', () => bench(make(blockCtor)));
  add('shape 12k: block instance, one literal', () => bench(make(blockLit)));
  add('shape 12k: text instance, ctor', () => bench(make(textCtor)));
  add('shape 12k: text instance, literal', () => bench(make(textLit)));
  add('shape 12k: text instance, ctor + 3 assigns (today)', () => bench(make(textCtorThenAssign)));
  add('shape 12k: text instance, one literal with all 11', () => bench(make(textLitFull)));
  add('shape 12k: signal as 2 objects (node literal + proto object)', () => bench(make(twoObj)));
  add('shape 12k: signal as ONE 18-field literal with __proto__', () => bench(make(mergedLit)));
  add('alloc loom signal()', () => bench(make(v => signal(v))));

  const dep = {x: 1};
  add('link 7f: literal', () => bench(make(v => link7(dep, dep))));
  add('link 7f: constructor function', () => bench(make(v => new (Link7F as any)(dep, dep))));
  add('link as 3 flat array pushes', () => bench(() => { const a: any[] = []; for (let i = 0; i < N; i++) { a.push(dep, i, i); } keep.push(a.length); }));

  const M = 400000;
  let hits = 0;
  const vals = [1, 'a', 2.5, NaN, 0, -0, 'a', 1];
  add('equality 400k: Object.is', () => bench(() => { for (let i = 0; i < M; i++) { if (Object.is(vals[i & 7], vals[(i + 1) & 7])) hits++; } }));
  add('equality 400k: === with NaN/0 fallback', () => bench(() => {
    for (let i = 0; i < M; i++) {
      const a = vals[i & 7], b = vals[(i + 1) & 7];
      if (a === b ? (a !== 0 || 1 / (a as number) === 1 / (b as number)) : a !== a && b !== b) hits++;
    }
  }));

  const texts = ['Ada', 12, 'x', 4.5, 'item 9', 7];
  let len = 0;
  add('text 200k: String(plainValue(v))', () => bench(() => { for (let i = 0; i < 200000; i++) { len += plainStr(texts[i % 6]).length; } }));
  add('text 200k: typeof fast path', () => bench(() => { for (let i = 0; i < 200000; i++) { len += fastStr(texts[i % 6]).length; } }));

  add('queue 100k: new array per flush', () => bench(() => { let q: any[] = []; for (let i = 0; i < 100000; i++) { const ready = q; q = []; ready.push(i); q.push(i); } }));
  add('queue 100k: two arrays swapped', () => bench(() => { let q: any[] = [], r: any[] = []; for (let i = 0; i < 100000; i++) { const ready = q; q = r; r = ready; ready.length = 0; ready.push(i); q.push(i); } }));

  let sum = 0;
  add('call 100k: arguments.length', () => bench(() => { for (let i = 0; i < 100000; i++) { sum += (f_args as any)(1, 1, 2, 3, 4, 4, 5, 5, 6, 7, 8, 8); } }));
  add('call 100k: fixed parameters', () => bench(() => { for (let i = 0; i < 100000; i++) { sum += f_fixed(1, 1, 2, 3, 4, 4, 5, 5, 6, 7, 8, 8); } }));
  add('call 100k: read through arguments[i]', () => bench(() => { for (let i = 0; i < 100000; i++) { sum += (f_args_read as any)(1, 1, 2, 3, 4, 4, 5, 5, 6, 7, 8, 8); } }));

  const fn = () => 3;
  add('probe 200k: try/catch around call', () => bench(() => { for (let i = 0; i < 200000; i++) { try { sum += fn(); } catch (e) { throw e; } } }));
  add('probe 200k: plain call', () => bench(() => { for (let i = 0; i < 200000; i++) { sum += fn(); } }));

  const base = signal(2);
  const W = 50000;
  add('write 50k: no subscriber', () => bench(() => { const w = signal(0); for (let i = 1; i <= W; i++) { w.value = i; } }));
  add('write 50k: one effect reads it', () => bench(() => { const w = signal(0); let t = 0; const stop = effect(() => { t += w.value; }); for (let i = 1; i <= W; i++) { w.value = i; } stop(); keep.push(t); }));
  add('write 50k: effect reads a computed of it', () => bench(() => { const w = signal(0); const c = computed(() => w.value * 2); let t = 0; const stop = effect(() => { t += c.value; }); for (let i = 1; i <= W; i++) { w.value = i; } stop(); keep.push(t); }));
  add('write 50k: equal write (no change)', () => bench(() => { const w = signal(1); const stop = effect(() => { w.value; }); for (let i = 1; i <= W; i++) { w.value = 1; } stop(); }));
  add('batch 5k x 10 writes, one effect reads all', () => bench(() => { const ws: any[] = []; for (let k = 0; k < 10; k++) { ws.push(signal(0)); } let t = 0; const stop = effect(() => { for (let k = 0; k < 10; k++) { t += ws[k].value; } }); for (let i = 1; i <= 5000; i++) { batch(() => { for (let k = 0; k < 10; k++) { ws[k].value = i; } }); } stop(); keep.push(t); }));
  add('derive parts 12k: computed() alone (no probe)', () => bench(() => { const a = []; for (let i = 0; i < N; i++) { a.push(computed(() => base.value * 2 + i)); } keep.push(a.length); }));
  add('derive parts 12k: derive that reads no signal (probe only)', () => bench(() => { const a = []; for (let i = 0; i < N; i++) { a.push(derive(() => i * 2)); } keep.push(a.length); }));
  add('derive parts 12k: derive that reads one signal (full)', () => bench(() => { const a = []; for (let i = 0; i < N; i++) { a.push(derive(() => base.value * 2 + i)); } keep.push(a.length); }));
  add('derive parts 12k: read of signal inside a plain loop', () => bench(() => { let t = 0; for (let i = 0; i < N; i++) { t += base.peek() * 2 + i; } keep.push(t); }));
  add('derive 12k: creation only (loom)', () => bench(() => { const a = []; for (let i = 0; i < N; i++) { a.push(derive(() => base.value * 2 + i)); } keep.push(a.length); }));
  add('closure 12k: allocate only', () => bench(() => { const a = []; for (let i = 0; i < N; i++) { a.push(() => base.value * 2 + i); } keep.push(a.length); }));
  keep.push(hits, len, sum);
  return queue;
}

export function MicroBenchScreen() {
  const [rows, setRows] = useState<[string, number][]>([]);
  const [done, setDone] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const queue = cases(() => {});
    let i = 0;
    const step = () => {
      if (cancelled) { return; }
      if (i >= queue.length) { setDone(true); return; }
      const [name, thunk] = queue[i++];
      const ms = thunk();
      console.log('[micro] ' + name + ' = ' + ms.toFixed(2));
      setRows(r => [...r, [name, ms]]);
      setTimeout(step, 30);
    };
    const t = setTimeout(step, 1200);
    return () => { cancelled = true; clearTimeout(t); };
  }, []);
  useScreenReady('primitives', true);
  return (
    <Screen>
      <Text>{done ? 'done' : 'running… ' + rows.length}</Text>
      {rows.map(([k, v]) => <Text key={k}>{k}: {v.toFixed(1)}</Text>)}
    </Screen>
  );
}
