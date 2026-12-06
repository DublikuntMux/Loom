// reactive: the compiler's reads on a device (react-native-loom/babel, `reactive`). On mount it runs a fixed
// script of writes and logs `[bench] reactive ...` lines: how often each component rendered (a read in JSX must
// not render, a read in the body must), then a Hermes micro-benchmark of store reads and writes against signals.
// The screen ends in a known state, for a screenshot: count 7 -> "14", open, "Bo", 3 todos with the second done.
import React, {useEffect} from 'react';
import {FlatList, StyleSheet, Text, View} from 'react-native';
import {computed, createStore, effect, signal, useLoomSignal} from 'react-native-loom';
import {Screen, useScreenReady} from '../components/common';
import {tc, themeColors, themedSheet} from '../theme';
import {log} from '../bench/probe';

const renders = {score: 0, panel: 0, profile: 0, list: 0};
const count = signal(1);
const open = signal(false);
const app = createStore({user: {name: 'Ann'}, todos: [{title: 'one', done: false}, {title: 'two', done: false}]});

function Score() {
  renders.score++;
  return <Text testID="score" style={styles.big}>{count.value * 2}</Text>;
}

function Panel() {
  renders.panel++;
  const fade = useLoomSignal(1);
  return (
    <View style={{opacity: fade.value}}>
      {open.value ? <Text testID="open" style={styles.big}>open</Text> : <Text style={styles.big}>closed</Text>}
    </View>
  );
}

function Profile() {
  renders.profile++;
  return <Text testID="name" style={styles.big}>{app.user.name}</Text>;
}

function Todos() {
  renders.list++;
  return (
    <FlatList
      data={app.todos}
      scrollEnabled={false}
      keyExtractor={item => item.title}
      renderItem={({item}) => <Text style={styles.row}>{(item.done ? '[x] ' : '[ ] ') + item.title}</Text>}
    />
  );
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

function time(label: string, fn: () => void): number {
  const start = Date.now();
  fn();
  const ms = Date.now() - start;
  log(`[bench] reactive perf ${label} ${ms}ms`);
  return ms;
}

function microBenchmark() {
  const N = 200000;
  const plain = {a: 1, nested: {b: 2}};
  const store = createStore({a: 1, nested: {b: 2}});
  const sig = signal(1);
  let sum = 0;
  time(`plain-read x${N}`, () => {
    for (let i = 0; i < N; i++) sum += plain.a;
  });
  const bare = new Proxy({a: 1}, {get: (t: any, k: any) => t[k]});
  time(`proxy-empty-trap-read x${N}`, () => {
    for (let i = 0; i < N; i++) sum += (bare as any).a;
  });
  const reflect = new Proxy({a: 1}, {get: (t: any, k: any, r: any) => Reflect.get(t, k, r)});
  time(`proxy-reflect-trap-read x${N}`, () => {
    for (let i = 0; i < N; i++) sum += (reflect as any).a;
  });
  const accessorState = {a: 1};
  const accessor: any = {};
  Object.defineProperty(accessor, 'a', {get: () => accessorState.a, set: v => (accessorState.a = v), enumerable: true});
  time(`accessor-read x${N}`, () => {
    for (let i = 0; i < N; i++) sum += accessor.a;
  });
  class Shaped {
    _a = 1;
    get a() {
      return this._a;
    }
  }
  const shaped: any = new Shaped();
  time(`prototype-getter-read x${N}`, () => {
    for (let i = 0; i < N; i++) sum += shaped.a;
  });
  time(`store-read-untracked x${N}`, () => {
    for (let i = 0; i < N; i++) sum += store.a;
  });
  time(`signal-read-untracked x${N}`, () => {
    for (let i = 0; i < N; i++) sum += sig.peek();
  });
  time(`store-read-tracked x${N}`, () => {
    computed(() => {
      let s = 0;
      for (let i = 0; i < N; i++) s += store.a;
      return s;
    }).value;
  });
  time(`signal-read-tracked x${N}`, () => {
    computed(() => {
      let s = 0;
      for (let i = 0; i < N; i++) s += sig.value;
      return s;
    }).value;
  });
  time(`store-nested-read-tracked x${N}`, () => {
    computed(() => {
      let s = 0;
      for (let i = 0; i < N; i++) s += store.nested.b;
      return s;
    }).value;
  });
  const W = 20000;
  const disposeA = effect(() => void store.a);
  const disposeS = effect(() => void sig.value);
  time(`store-write-observed x${W}`, () => {
    for (let i = 0; i < W; i++) store.a = i;
  });
  time(`signal-write-observed x${W}`, () => {
    for (let i = 0; i < W; i++) sig.value = i;
  });
  disposeA();
  disposeS();
  time(`store-write-unobserved x${W}`, () => {
    for (let i = 0; i < W; i++) store.nested.b = i;
  });
  log(`[bench] reactive perf checksum ${sum > 0}`);
}

export function ReactiveScreen() {
  useScreenReady('reactive', true);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await wait(500);
      const before = {...renders};
      count.value = 7;
      app.user.name = 'Bo';
      await wait(300);
      log(`[bench] reactive jsx-reads renders score=${renders.score - before.score} profile=${renders.profile - before.profile} (expect 0 0)`);
      open.value = true;
      await wait(300);
      log(`[bench] reactive body-read renders panel=${renders.panel - before.panel} (expect 1)`);
      app.todos.push({title: 'three', done: false});
      app.todos[1].done = true;
      await wait(300);
      log(`[bench] reactive store-to-flatlist renders list=${renders.list - before.list} (expect 1 or 2)`);
      if (!cancelled) {
        microBenchmark();
        log('[bench] reactive done');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return (
    <Screen>
      <View style={styles.box}>
        <Score />
        <Panel />
        <Profile />
        <Todos />
      </View>
    </Screen>
  );
}

const styles = themedSheet(c => StyleSheet.create({
  box: {padding: 16, gap: 8},
  big: {fontSize: 22, color: c.sub},
  row: {fontSize: 18, color: c.sub, paddingVertical: 2},
}));
