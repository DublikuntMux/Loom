import React, {memo, useEffect, useMemo, useRef, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {Canvas, LinearGradient as SkGradient, Path, Skia, vec} from '@shopify/react-native-skia';
import Svg, {Circle, Defs, LinearGradient, Path as SvgPath, Rect, Stop} from 'react-native-svg';
import LinearGradientView from 'react-native-linear-gradient';
import {useQuery} from '@tanstack/react-query';
import {api} from '../api';
import {Button, ErrorScreen, ReadyMark, Screen, Sub, Title, useScreenReady} from '../components/common';
import {registerController} from '../bench/bridge';
import {emit} from '../bench/events';
import {useTheme} from '../theme';
import {wsSend, wsSubscribe} from '../ws';

type Dash = {series: number[][]; counters: {id: number; label: string; value: number}[]};

const W = 320;
const H = 120;

function SkiaChart({points, color}: {points: number[]; color: string}) {
  const path = useMemo(() => {
    const d = points.map((v, i) => `${i ? 'L' : 'M'}${(i / (points.length - 1)) * W},${H - (v / 110) * H}`).join(' ');
    return Skia.Path.MakeFromSVGString(d)!;
  }, [points]);
  return (
    <Canvas style={{width: W, height: H}}>
      <Path path={path} style="stroke" strokeWidth={2.5} color={color}>
        <SkGradient start={vec(0, 0)} end={vec(W, 0)} colors={[color, '#ff6b6b']} />
      </Path>
    </Canvas>
  );
}

function SvgChart({points, color}: {points: number[]; color: string}) {
  const d = useMemo(() => points.map((v, i) => `${i ? 'L' : 'M'}${(i / (points.length - 1)) * W},${H - (v / 110) * H}`).join(' '), [points]);
  return (
    <Svg width={W} height={H}>
      <Defs>
        <LinearGradient id="g" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={color} stopOpacity="0.4" />
          <Stop offset="1" stopColor={color} stopOpacity="0" />
        </LinearGradient>
      </Defs>
      <SvgPath d={`${d} L${W},${H} L0,${H} Z`} fill="url(#g)" />
      <SvgPath d={d} stroke={color} strokeWidth={2} fill="none" />
      {points.filter((_, i) => i % 10 === 0).map((v, i) => (
        <Circle key={i} cx={(i * 10 / (points.length - 1)) * W} cy={H - (v / 110) * H} r={3} fill={color} />
      ))}
      <Rect x={0} y={H - 1} width={W} height={1} fill={color} opacity={0.3} />
    </Svg>
  );
}

const Counter = memo(function Counter({label, value, colors}: {label: string; value: number; colors: [string, string]}) {
  return (
    <LinearGradientView colors={colors} start={{x: 0, y: 0}} end={{x: 1, y: 1}} style={styles.counter}>
      <Text style={styles.counterLabel}>{label}</Text>
      <Text style={styles.counterValue}>{value.toLocaleString()}</Text>
    </LinearGradientView>
  );
});

const GRADIENTS: [string, string][] = [['#4facfe', '#00f2fe'], ['#fa709a', '#fee140'], ['#a18cd1', '#fbc2eb'], ['#43e97b', '#38f9d7'], ['#f093fb', '#f5576c'], ['#667eea', '#764ba2']];

export function Dashboard() {
  const {colors} = useTheme();
  const q = useQuery({queryKey: ['dashboard'], queryFn: () => api<Dash>('/dashboard')});
  const [values, setValues] = useState<number[] | null>(null);
  const [series, setSeries] = useState<number[][] | null>(null);
  const ticks = useRef(0);
  const [laidOut, setLaidOut] = useState(false);

  useEffect(() => {
    if (q.data && !series) {
      setSeries(q.data.series);
      setValues(q.data.counters.map(c => c.value));
    }
  }, [q.data, series]);

  useEffect(() => {
    const off = wsSubscribe(msg => {
      if (msg.type !== 'tick') {
        return;
      }
      ticks.current++;
      setValues(msg.values);
      if (msg.point !== null) {
        setSeries(s => s && s.map((line, i) => [...line.slice(1), msg.point + i * 3]));
      }
      emit('tick');
    });
    const unreg = registerController('dashboard', {start: (tickMs: number) => wsSend({type: 'start', stream: 'ticks', tickMs})});
    return () => {
      off();
      unreg();
    };
  }, []);

  useScreenReady('dashboard', laidOut && !!series);
  if (q.isError) {
    return <ErrorScreen message={String(q.error)} />;
  }
  return (
    <Screen>
      <ScrollView testID="dashboard-scroll" contentContainerStyle={{padding: 12, gap: 12}} onLayout={() => setLaidOut(true)}>
        <View style={styles.counters}>
          {(q.data?.counters ?? []).map((c, i) => (
            <Counter key={c.id} label={c.label} value={values?.[i] ?? c.value} colors={GRADIENTS[i % GRADIENTS.length]} />
          ))}
        </View>
        {(series ?? []).map((line, i) => (
          <View key={i} style={[styles.chart, {backgroundColor: colors.card}]}>
            <Title>{i % 2 ? 'SVG' : 'Skia'} series {i + 1}</Title>
            <Sub>updates every second</Sub>
            {i % 2 ? <SvgChart points={line} color="#1d9bf0" /> : <SkiaChart points={line} color="#7856ff" />}
          </View>
        ))}
        <Button testID="start-ticks" label="Start live updates" onPress={() => wsSend({type: 'start', stream: 'ticks', tickMs: 100})} />
      </ScrollView>
      <ReadyMark id="dashboard" />
    </Screen>
  );
}

type Event = {id: string; day: number; start: number; length: number; title: string; color: number};
const EVENT_COLORS = ['#1d9bf0', '#7856ff', '#f4511e', '#0b8043', '#e67c73', '#8e24aa'];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const DayCell = memo(function DayCell({day, events, dim}: {day: number; events: Event[]; dim: boolean}) {
  const {colors} = useTheme();
  return (
    <View style={[styles.dayCell, {borderColor: colors.border, opacity: dim ? 0.4 : 1}]}>
      <Text style={{color: colors.text, fontSize: 12}}>{day}</Text>
      {events.slice(0, 3).map(e => (
        <View key={e.id} style={[styles.eventPill, {backgroundColor: EVENT_COLORS[e.color]}]}>
          <Text numberOfLines={1} style={styles.eventText}>
            {e.title}
          </Text>
        </View>
      ))}
    </View>
  );
});

export function Calendar() {
  const {colors} = useTheme();
  const [month, setMonth] = useState(0);
  const q = useQuery({queryKey: ['calendar', month], queryFn: () => api<{items: Event[]}>(`/calendar?month=${month}`)});
  const [laidOut, setLaidOut] = useState(false);
  const [view, setView] = useState<'month' | 'week'>('month');
  useScreenReady('calendar', laidOut && !!q.data);
  useEffect(() => registerController('calendar', {setMonth}), []);
  useEffect(() => emit('month'), [month, q.data]);
  const byDay = useMemo(() => {
    const m = new Map<number, Event[]>();
    for (const e of q.data?.items ?? []) {
      m.set(e.day, [...(m.get(e.day) ?? []), e]);
    }
    return m;
  }, [q.data]);
  // 42 cells: the month starts on a weekday that depends on the month index.
  const offset = (month * 3) % 7;
  const cells = Array.from({length: 42}, (_, i) => {
    const day = i - offset + 1;
    return {i, day: day < 1 ? 30 + day : day > 31 ? day - 31 : day, dim: day < 1 || day > 31};
  });
  if (q.isError) {
    return <ErrorScreen message={String(q.error)} />;
  }
  return (
    <Screen>
      <View style={styles.calHeader}>
        <Pressable testID="prev-month" onPress={() => setMonth(m => m - 1)}>
          <Text style={{color: colors.primary, fontSize: 20}}>‹</Text>
        </Pressable>
        <Title>Month {month}</Title>
        <Pressable testID="next-month" onPress={() => setMonth(m => m + 1)}>
          <Text style={{color: colors.primary, fontSize: 20}}>›</Text>
        </Pressable>
        <Pressable testID="toggle-view" onPress={() => setView(v => (v === 'month' ? 'week' : 'month'))}>
          <Text style={{color: colors.primary}}>{view}</Text>
        </Pressable>
      </View>
      <View style={styles.weekStrip}>
        {DAYS.map(d => (
          <Text key={d} style={[styles.weekDay, {color: colors.sub}]}>
            {d}
          </Text>
        ))}
      </View>
      {view === 'month' ? (
        <View style={styles.grid} onLayout={() => setLaidOut(true)} testID="month-grid">
          {cells.map(c => (
            <DayCell key={c.i} day={c.day} dim={c.dim} events={c.dim ? [] : byDay.get(c.day) ?? []} />
          ))}
        </View>
      ) : (
        <ScrollView onLayout={() => setLaidOut(true)}>
          <View style={{height: 24 * 48}}>
            {Array.from({length: 24}, (_, h) => (
              <View key={h} style={[styles.hourRow, {top: h * 48, borderColor: colors.border}]}>
                <Text style={{color: colors.sub, fontSize: 11}}>{h}:00</Text>
              </View>
            ))}
            {(q.data?.items ?? []).filter(e => e.day <= 7).map(e => (
              <View
                key={e.id}
                style={[styles.timeEvent, {top: e.start * 48, height: e.length * 48 - 2, left: 40 + (e.day - 1) * 46, backgroundColor: EVENT_COLORS[e.color], zIndex: e.length}]}>
                <Text style={styles.eventText} numberOfLines={2}>
                  {e.title}
                </Text>
              </View>
            ))}
          </View>
        </ScrollView>
      )}
      <ReadyMark id="calendar" />
    </Screen>
  );
}

const styles = StyleSheet.create({
  counters: {flexDirection: 'row', flexWrap: 'wrap', gap: 10},
  counter: {width: '47%', padding: 14, borderRadius: 14},
  counterLabel: {color: '#fff', opacity: 0.85},
  counterValue: {color: '#fff', fontSize: 24, fontWeight: '700'},
  chart: {padding: 12, borderRadius: 14, alignItems: 'center'},
  calHeader: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 12},
  weekStrip: {flexDirection: 'row'},
  weekDay: {flex: 1, textAlign: 'center', fontSize: 12, paddingBottom: 4},
  grid: {flexDirection: 'row', flexWrap: 'wrap'},
  dayCell: {width: `${100 / 7}%`, height: 86, borderWidth: StyleSheet.hairlineWidth, padding: 2},
  eventPill: {borderRadius: 3, paddingHorizontal: 3, marginTop: 2},
  eventText: {color: '#fff', fontSize: 10},
  hourRow: {position: 'absolute', left: 0, right: 0, height: 48, borderTopWidth: StyleSheet.hairlineWidth, paddingLeft: 4},
  timeEvent: {position: 'absolute', width: 44, borderRadius: 4, padding: 2},
});
