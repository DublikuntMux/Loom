// Specialized per-commit benchmarks (see bench/commits.js): each scenario is scripted from JS, with
// no touch input, so every step produces the same commits on both renderers. The phase recorder
// (src/bench/phase.ts, profiling builds) records every commit; the controller emits the rows.
import React, {memo, useCallback, useEffect, useRef, useState} from 'react';
import {FlatList, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {LegendList, type LegendListRef} from '@legendapp/list/react-native';
import {RemoteImage, ReadyMark, Screen, useScreenReady} from '../components/common';
import {registerController} from '../bench/bridge';
import {log} from '../bench/probe';
import {takeCommitLines} from '../bench/phase';

type Phase = {setStep(step: number): void; clear(): void};
const phase = () => (globalThis as {__loomPhase?: Phase}).__loomPhase;

const COLORS = ['#1d9bf0', '#7856ff', '#f4511e', '#0b8043', '#e67c73', '#8e24aa', '#fbbc04'];
const WORDS = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet', 'kilo', 'lima'];
const text = (i: number, n: number) => Array.from({length: n}, (_, k) => WORDS[(i * 7 + k * 3) % WORDS.length]).join(' ');
const noop = () => {};

// A realistic row: avatar image, title and body text, nested views, a pressable.
const Row = memo(function Row({i, tick = 0}: {i: number; tick?: number}) {
  return (
    <View style={styles.row}>
      <RemoteImage url={`/img/row${i % 60}/`} size={128} style={styles.avatar} />
      <View style={styles.col}>
        <Text style={styles.title} numberOfLines={1}>{`#${i} ${text(i, 4)}`}</Text>
        <Text style={[styles.body, tick % 2 ? styles.bodyAlt : null]} numberOfLines={2}>{text(i + 1, 14)}</Text>
        <View style={styles.meta}>
          <View style={[styles.dot, {backgroundColor: COLORS[(i + tick) % COLORS.length], width: 8 + (tick % 4)}]} />
          <Text style={styles.small}>{`${i * 3 + tick} likes`}</Text>
        </View>
      </View>
      <Pressable onPress={noop} style={styles.button}>
        <Text style={styles.small}>Like</Text>
      </Pressable>
    </View>
  );
});

const ROWS = 400;
const DATA = Array.from({length: ROWS}, (_, i) => ({id: String(i), i}));
const ROW_HEIGHT = 88;

/** A big dashboard-like screen: a couple of thousand host nodes with inline and StyleSheet styles mixed. */
function Heavy() {
  const cards = Array.from({length: 60}, (_, i) => i);
  return (
    <View style={styles.heavy}>
      {cards.map(i => (
        <View key={i} style={[styles.card, {borderLeftColor: COLORS[i % COLORS.length], marginTop: i % 3}]}>
          <View style={styles.cardHead}>
            <RemoteImage url={`/img/card${i % 40}/`} size={128} style={styles.avatar} />
            <View style={styles.col}>
              <Text style={styles.title}>{`Card ${i}`}</Text>
              <Text style={styles.small}>{text(i, 3)}</Text>
            </View>
          </View>
          <View style={styles.cardBody}>
            {[0, 1, 2].map(k => (
              <View key={k} style={[styles.stat, {backgroundColor: COLORS[(i + k) % COLORS.length], opacity: 0.6 + k * 0.1}]}>
                <Text style={styles.statText}>{`${i * 11 + k}`}</Text>
                <View style={styles.bar}>
                  <View style={[styles.barFill, {width: 20 + ((i * 7 + k * 13) % 60)}]} />
                </View>
              </View>
            ))}
          </View>
          <Pressable onPress={noop} style={styles.button}>
            <Text style={styles.small}>Open</Text>
          </Pressable>
        </View>
      ))}
    </View>
  );
}

type Mode = 'idle' | 'legend' | 'flat' | 'burst' | 'heavy';

const settle = (ms = 120) => new Promise<void>(r => setTimeout(r, ms));

export function CommitsScreen() {
  const [mode, setMode] = useState<Mode>('idle');
  const [tick, setTick] = useState(0);
  const legend = useRef<LegendListRef>(null);
  const flat = useRef<FlatList>(null);
  const modeRef = useRef<Mode>('idle');
  useScreenReady('commits', true);

  const show = useCallback(async (next: Mode) => {
    modeRef.current = next;
    setMode(next);
    await settle(700);
  }, []);

  useEffect(
    () =>
      registerController('commits', {
        /** Step-scrolls a list: each step jumps by `stepPx` and lets the recycling commits settle. */
        scroll: async (kind: 'legend' | 'flat', steps: number, stepPx: number) => {
          await show(kind);
          phase()?.clear();
          for (let s = 1; s <= steps; s++) {
            phase()?.setStep(s);
            const offset = s * stepPx;
            if (kind === 'legend') {
              legend.current?.scrollToOffset({offset, animated: false});
            } else {
              flat.current?.scrollToOffset({offset, animated: false});
            }
            await settle();
          }
          takeCommitLines(`${kind}-scroll`).forEach(line => log(line));
          await show('idle');
        },
        /** Updates a burst of rows: each step changes a couple of props and a style on every row. */
        burst: async (steps: number) => {
          await show('burst');
          phase()?.clear();
          for (let s = 1; s <= steps; s++) {
            phase()?.setStep(s);
            setTick(s);
            await settle();
          }
          takeCommitLines('update-burst').forEach(line => log(line));
          await show('idle');
        },
        /** Mounts the heavy screen from nothing, `times` times: the first is cold, the rest are warm. */
        heavy: async (times: number) => {
          for (let t = 0; t < times; t++) {
            await show('idle');
            phase()?.clear();
            phase()?.setStep(t);
            modeRef.current = 'heavy';
            setMode('heavy');
            await settle(900);
            takeCommitLines(t === 0 ? 'heavy-cold' : `heavy-warm`).forEach(line => log(line));
          }
          await show('idle');
        },
      }),
    [show],
  );

  return (
    <Screen>
      {mode === 'legend' ? (
        <LegendList
          ref={legend}
          data={DATA}
          estimatedItemSize={ROW_HEIGHT}
          recycleItems
          keyExtractor={item => item.id}
          renderItem={({item}) => <Row i={item.i} />}
        />
      ) : null}
      {mode === 'flat' ? (
        <FlatList
          ref={flat}
          data={DATA}
          getItemLayout={(_, index) => ({length: ROW_HEIGHT, offset: ROW_HEIGHT * index, index})}
          keyExtractor={item => item.id}
          renderItem={({item}) => <Row i={item.i} />}
        />
      ) : null}
      {mode === 'burst' ? (
        <ScrollView>
          {DATA.slice(0, 100).map(item => (
            <Row key={item.id} i={item.i} tick={tick} />
          ))}
        </ScrollView>
      ) : null}
      {mode === 'heavy' ? (
        <ScrollView>
          <Heavy />
        </ScrollView>
      ) : null}
      <ReadyMark id="commits" />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', padding: 8, height: ROW_HEIGHT, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#8883'},
  avatar: {width: 48, height: 48, borderRadius: 24, overflow: 'hidden'},
  col: {flex: 1, marginHorizontal: 10},
  title: {fontSize: 15, fontWeight: '600', color: '#111'},
  body: {fontSize: 13, color: '#444', marginTop: 2},
  bodyAlt: {color: '#06c'},
  meta: {flexDirection: 'row', alignItems: 'center', marginTop: 4},
  dot: {height: 8, borderRadius: 4, marginRight: 6},
  small: {fontSize: 12, color: '#666'},
  button: {paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, borderWidth: 1, borderColor: '#8885'},
  heavy: {padding: 8},
  card: {borderLeftWidth: 4, backgroundColor: '#fafafa', padding: 8, marginBottom: 8, borderRadius: 6},
  cardHead: {flexDirection: 'row', alignItems: 'center'},
  cardBody: {flexDirection: 'row', marginVertical: 6},
  stat: {flex: 1, padding: 6, marginRight: 6, borderRadius: 4},
  statText: {fontSize: 14, color: '#fff'},
  bar: {height: 4, backgroundColor: '#fff5', marginTop: 4},
  barFill: {height: 4, backgroundColor: '#fff'},
});
