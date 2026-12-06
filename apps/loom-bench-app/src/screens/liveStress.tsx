import React, {memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore} from 'react';
import {Platform, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {signal} from 'react-native-loom';
import {useScreenReady} from '../components/common';
import {useTheme} from '../theme';

const MONO = Platform.select({ios: 'Menlo', default: 'monospace'});
const UP = 'rgba(34,197,94,0.38)';
const DOWN = 'rgba(239,68,68,0.38)';

function FpsMeter({label}: {label: string}) {
  const {colors} = useTheme();
  const [fps, setFps] = useState(0);
  useEffect(() => {
    let frames = 0;
    let last = Date.now();
    let id = requestAnimationFrame(function tick() {
      frames++;
      const now = Date.now();
      if (now - last >= 500) {
        setFps((frames * 1000) / (now - last));
        frames = 0;
        last = now;
      }
      id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
  }, []);
  const color = fps >= 55 ? '#16a34a' : fps >= 35 ? '#d97706' : '#dc2626';
  return (
    <View style={styles.meter}>
      <Text style={[styles.fps, {color, fontFamily: MONO}]} testID="fps">
        {fps.toFixed(1)}
        <Text style={[styles.fpsUnit, {color: colors.sub}]}> fps</Text>
      </Text>
      <Text style={[styles.meterLabel, {color: colors.sub}]}>{label}</Text>
    </View>
  );
}

function Chips<T extends string | number>({values, value, onChange, format}: {values: T[]; value: T; onChange: (v: T) => void; format?: (v: T) => string}) {
  const {colors} = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsScroll} contentContainerStyle={styles.chips}>
      {values.map(v => {
        const on = v === value;
        return (
          <Pressable
            key={String(v)}
            testID={`chip-${v}`}
            onPress={() => onChange(v)}
            style={[styles.chip, {backgroundColor: on ? colors.primary : colors.card, borderColor: on ? colors.primary : colors.border}]}>
            <Text style={{color: on ? colors.onPrimary : colors.text, fontWeight: '600', fontSize: 13}}>{format ? format(v) : String(v)}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

// ---- Market: 800 live prices ----------------------------------------------------------------

const CELLS = 800;
const COLS = 8;
const prices = new Float64Array(CELLS).map(() => 100 + Math.random() * 100);
const dirs = new Int8Array(CELLS);
const versions = new Int32Array(CELLS);
const listeners: Array<(() => void) | undefined> = new Array(CELLS);
const sigs = Array.from({length: CELLS}, (_, i) => signal({price: prices[i], dir: 0}));

function step(i: number, mode: 'state' | 'signals') {
  const next = prices[i] * (1 + (Math.random() - 0.5) * 0.04);
  dirs[i] = next >= prices[i] ? 1 : -1;
  prices[i] = next;
  if (mode === 'signals') {
    sigs[i].value = {price: next, dir: dirs[i]};
  } else {
    versions[i]++;
    listeners[i]?.();
  }
}

const StateCell = memo(function StateCell({i}: {i: number}) {
  const {colors} = useTheme();
  useSyncExternalStore(
    cb => {
      listeners[i] = cb;
      return () => {
        listeners[i] = undefined;
      };
    },
    () => versions[i],
  );
  const d = dirs[i];
  return (
    <View style={[styles.cell, d > 0 && {backgroundColor: UP}, d < 0 && {backgroundColor: DOWN}]}>
      <Text style={[styles.cellText, {color: colors.text, fontFamily: MONO}]}>{prices[i].toFixed(2)}</Text>
    </View>
  );
});

const SignalCell = memo(function SignalCell({sig}: {sig: (typeof sigs)[number]}) {
  const {colors} = useTheme();
  return (
    <View style={[styles.cell, {backgroundColor: sig.value.dir > 0 ? UP : sig.value.dir < 0 ? DOWN : 'transparent'}]}>
      <Text style={[styles.cellText, {color: colors.text, fontFamily: MONO}]}>{sig.value.price.toFixed(2)}</Text>
    </View>
  );
});

const LOADS = [0, 100, 200, 400, 800, 1600];

export function LiveMarketScreen() {
  const {colors} = useTheme();
  useScreenReady('live-market', true);
  const [load, setLoad] = useState(0);
  const [mode, setMode] = useState<'state' | 'signals'>('state');
  useEffect(() => {
    if (load === 0) {
      return;
    }
    let id = requestAnimationFrame(function tick() {
      for (let k = 0; k < load; k++) {
        step((Math.random() * CELLS) | 0, mode);
      }
      id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
  }, [load, mode]);
  return (
    <View style={[styles.root, {backgroundColor: colors.bg}]}>
      <View style={styles.head}>
        <View style={{flex: 1}}>
          <Text style={[styles.big, {color: colors.text}]}>{load.toLocaleString()}</Text>
          <Text style={[styles.meterLabel, {color: colors.sub}]}>updates per frame, 800 prices</Text>
        </View>
        <FpsMeter label="JS frames" />
      </View>
      <Chips values={LOADS} value={load} onChange={setLoad} format={v => v.toLocaleString()} />
      <Chips values={['state', 'signals'] as const} value={mode} onChange={setMode} format={v => (v === 'state' ? 'React state' : 'Loom signals')} />
      <ScrollView style={{flex: 1}} contentContainerStyle={styles.grid} key={mode}>
        {mode === 'state'
          ? Array.from({length: CELLS}, (_, i) => <StateCell key={i} i={i} />)
          : sigs.map((sig, i) => <SignalCell key={i} sig={sig} />)}
      </ScrollView>
    </View>
  );
}

// ---- Ranks: a leaderboard that re-sorts ------------------------------------------------------

type Player = {id: number; name: string; level: number; score: number};
const PALETTE = ['#e11d48', '#7c3aed', '#2563eb', '#0891b2', '#16a34a', '#ca8a04', '#ea580c', '#db2777'];
const initialPlayers = (): Player[] =>
  Array.from({length: 100}, (_, id) => ({id, name: `Player ${String(id + 1).padStart(4, '0')}`, level: 1 + ((id * 7) % 60), score: 800 + ((id * 37) % 400)}));

const Row = memo(function Row({p, rank}: {p: Player; rank: number}) {
  const {colors} = useTheme();
  return (
    <View style={[styles.row, {borderBottomColor: colors.border}, rank <= 3 && {backgroundColor: colors.brandSoft}]}>
      <Text style={[styles.rank, {color: colors.sub, fontFamily: MONO}]}>{rank}</Text>
      <View style={[styles.avatar, {backgroundColor: PALETTE[p.id % PALETTE.length]}]}>
        <Text style={styles.avatarText}>{String(p.id + 1).padStart(2, '0')}</Text>
      </View>
      <View style={{flex: 1}}>
        <Text style={[styles.name, {color: colors.text}]}>{p.name}</Text>
        <Text style={[styles.level, {color: colors.sub}]}>Level {p.level}</Text>
      </View>
      <Text style={[styles.score, {color: colors.text, fontFamily: MONO}]}>{p.score}</Text>
    </View>
  );
});

const MOVERS = [1, 13, 25, 37, 48];

export function LiveRanksScreen() {
  const {colors} = useTheme();
  useScreenReady('live-ranks', true);
  const [movers, setMovers] = useState(1);
  const [players, setPlayers] = useState(() => initialPlayers().sort((a, b) => b.score - a.score));
  const [ms, setMs] = useState(0);
  const started = useRef(0);
  const moversRef = useRef(movers);
  moversRef.current = movers;
  useEffect(() => {
    const timer = setInterval(() => {
      started.current = Date.now();
      setPlayers(prev => {
        const next = prev.map(p => ({...p}));
        for (let k = 0; k < moversRef.current; k++) {
          const p = next[(Math.random() * next.length) | 0];
          p.score = Math.max(0, p.score + Math.round((Math.random() - 0.5) * 300));
        }
        return next.sort((a, b) => b.score - a.score);
      });
    }, 250);
    return () => clearInterval(timer);
  }, []);
  useLayoutEffect(() => {
    if (started.current) {
      setMs(m => (m === 0 ? Date.now() - started.current : m * 0.8 + (Date.now() - started.current) * 0.2));
    }
  }, [players]);
  return (
    <View style={[styles.root, {backgroundColor: colors.bg}]}>
      <View style={styles.head}>
        <View style={{flex: 1}}>
          <Text style={[styles.big, {color: colors.text}]}>{movers}</Text>
          <Text style={[styles.meterLabel, {color: colors.sub}]}>scores change every 250 ms, 100 rows</Text>
        </View>
        <FpsMeter label={`sort + render ${ms.toFixed(0)} ms`} />
      </View>
      <Chips values={MOVERS} value={movers} onChange={setMovers} />
      <ScrollView style={{flex: 1}}>
        {players.map((p, i) => (
          <Row key={p.id} p={p} rank={i + 1} />
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  head: {flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4},
  big: {fontSize: 36, fontWeight: '800', letterSpacing: -1},
  meter: {alignItems: 'flex-end'},
  fps: {fontSize: 30, fontWeight: '800'},
  fpsUnit: {fontSize: 13, fontWeight: '600'},
  meterLabel: {fontSize: 12.5},
  chipsScroll: {flexGrow: 0},
  chips: {paddingHorizontal: 16, paddingVertical: 8, gap: 8},
  chip: {paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, borderWidth: 1},
  grid: {flexDirection: 'row', flexWrap: 'wrap'},
  cell: {width: `${100 / COLS}%`, height: 22, alignItems: 'center', justifyContent: 'center'},
  cellText: {fontSize: 9},
  row: {flexDirection: 'row', alignItems: 'center', gap: 12, height: 56, paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth},
  rank: {width: 24, fontSize: 12, textAlign: 'right'},
  avatar: {width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center'},
  avatarText: {color: '#fff', fontSize: 11, fontWeight: '700'},
  name: {fontSize: 14.5, fontWeight: '600'},
  level: {fontSize: 12},
  score: {fontSize: 15, fontWeight: '700'},
});
