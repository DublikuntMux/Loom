// Feature check screens: each runs its sequence by itself on a timer (for recording) and has buttons to repeat it.
import React, {Activity, useEffect, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {LoomPerformance, measureText, useLayout, useLoomComputed, useLoomSignal} from 'react-native-loom';
import {Screen, useScreenReady} from '../components/common';
import {tc, themeColors, themedSheet} from '../theme';

function useSequence(steps: Array<[number, () => void]>) {
  useEffect(() => {
    const timers = steps.map(([ms, fn]) => setTimeout(fn, ms));
    return () => timers.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

function Button({label, onPress}: {label: string; onPress: () => void}) {
  return (
    <Pressable testID={`feat-${label}`} onPress={onPress} style={s.button}>
      <Text style={s.buttonText}>{label}</Text>
    </Pressable>
  );
}

// feat-transition: the `transition` style on paint and frame, and `height: 'auto'` with the views below following.
export function FeatTransitionScreen() {
  useScreenReady('feat-transition', true);
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useSequence([
    [1000, () => setOpen(true)],
    [2500, () => setExpanded(true)],
    [4000, () => setOpen(false)],
    [5500, () => setExpanded(false)],
  ]);
  return (
    <Screen style={s.root}>
      <View style={s.row}>
        <Button label="box" onPress={() => setOpen(o => !o)} />
        <Button label="accordion" onPress={() => setExpanded(e => !e)} />
      </View>
      <View
        style={{
          width: open ? 260 : 120,
          height: open ? 120 : 60,
          opacity: open ? 1 : 0.5,
          borderRadius: open ? 32 : 4,
          backgroundColor: open ? '#E4572E' : '#2E86AB',
          transform: [{rotate: open ? '12deg' : '0deg'}],
          transition: {duration: 600, easing: 'ease-in-out'},
        }}
      />
      <Text style={{fontSize: 28, fontWeight: '800', color: open ? '#E4572E' : '#2E86AB', transition: {duration: 600, easing: 'ease-in-out'}}}>
        Text color
      </Text>
      <Text style={s.h}>Accordion</Text>
      <View style={{height: expanded ? 'auto' : 0, overflow: 'hidden', backgroundColor: '#FCE38A', transition: 600}}>
        <Text style={{padding: 8}}>{'First line of the body\nSecond line\nThird line'}</Text>
      </View>
      <View style={s.follow}>
        <Text style={tc()}>Pushed down with the accordion</Text>
      </View>
      <Text style={tc()}>And this text too</Text>
    </Screen>
  );
}

// feat-when: `when` switches a row to a column below 300 pt, in the layout's frame; `useLayout` shows the width.
export function FeatWhenScreen() {
  useScreenReady('feat-when', true);
  const [wide, setWide] = useState(true);
  const [layout, onLayout] = useLayout();
  const label = useLoomComputed(() => `parent width ${Math.round(layout.value.width)}`);
  useSequence([
    [1200, () => setWide(false)],
    [2600, () => setWide(true)],
  ]);
  return (
    <Screen style={s.root}>
      <Button label="resize" onPress={() => setWide(w => !w)} />
      <View style={{width: wide ? 340 : 240}} onLayout={onLayout}>
        <View
          style={{
            flexDirection: 'row',
            backgroundColor: '#95E1D3',
            when: [{maxWidth: 300, style: {flexDirection: 'column', backgroundColor: '#F38181'}}],
          }}>
          <View style={s.cellA} />
          <View style={s.cellB} />
        </View>
      </View>
      <Text style={tc()}>{label}</Text>
      <Text style={tc()}>{wide ? 'expect: row, green' : 'expect: column, red'}</Text>
    </Screen>
  );
}

const SAMPLE = 'The quick brown fox jumps over the lazy dog, then naps in the warm afternoon sun for a while.';
const TEXT_STYLE = {fontSize: 17, lineHeight: 22};

// feat-measure: `measureText` against the laid-out height, truncation, and the error for a bad argument.
export function FeatMeasureScreen() {
  useScreenReady('feat-measure', true);
  const [laidOut, setLaidOut] = useState(0);
  const lines: string[] = [];
  try {
    const m = measureText(SAMPLE, TEXT_STYLE, {width: 200});
    const t = measureText(SAMPLE, TEXT_STYLE, {width: 200, numberOfLines: 2});
    lines.push(`measured ${m.width.toFixed(1)} x ${m.height.toFixed(1)}`, `2 lines: ${t.height.toFixed(1)}, truncated ${t.truncated}`);
  } catch (e: any) {
    lines.push('error ' + e.message);
  }
  try {
    measureText(SAMPLE, TEXT_STYLE, {width: -5});
  } catch (e: any) {
    lines.push('bad width: ' + e.message);
  }
  return (
    <Screen style={s.root}>
      <View style={{width: 200}}>
        <Text style={TEXT_STYLE} onLayout={e => setLaidOut(e.nativeEvent.layout.height)}>
          {SAMPLE}
        </Text>
      </View>
      <Text style={tc()}>laid out {laidOut.toFixed(1)}</Text>
      {lines.map(l => (
        <Text key={l} style={s.mono}>
          {l}
        </Text>
      ))}
    </Screen>
  );
}

// feat-activity: signal writes to a hidden <Activity> are held and land when it shows again.
export function FeatActivityScreen() {
  useScreenReady('feat-activity', true);
  const [hidden, setHidden] = useState(false);
  const count = useLoomSignal(0);
  useSequence([
    [800, () => setHidden(true)],
    [1100, () => (count.value = 41)],
    [1400, () => (count.value = 42)],
    [2000, () => setHidden(false)],
  ]);
  return (
    <Screen style={s.root}>
      <View style={s.row}>
        <Button label="toggle" onPress={() => setHidden(h => !h)} />
        <Button label="+1" onPress={() => (count.value += 1)} />
      </View>
      <Activity mode={hidden ? 'hidden' : 'visible'}>
        <View style={s.row}>
          <Text style={{fontSize: 20}}>count </Text>
          <Text style={{fontSize: 20}}>{count}</Text>
        </View>
      </Activity>
      <Text style={tc()}>hidden {String(hidden)} · expect 42 after showing</Text>
    </Screen>
  );
}

function busy(ms: number) {
  const end = Date.now() + ms;
  while (Date.now() < end) {}
}

// feat-perf: long frames recorded in release, with phases; the stall button blocks JavaScript for 150 ms.
export function FeatPerfScreen() {
  useScreenReady('feat-perf', true);
  const [report, setReport] = useState('');
  useEffect(() => {
    LoomPerformance.start({budgetMs: 32});
    return () => LoomPerformance.stop();
  }, []);
  const take = () => {
    const {frames, dropped} = LoomPerformance.takeLongFrames();
    const list = frames
      .map(f => `${f.duration.toFixed(0)}ms js${f.phases.javascript.toFixed(0)} c${f.phases.commit.toFixed(0)} m${f.phases.mount.toFixed(0)} o${f.phases.other.toFixed(0)}`)
      .join('\n');
    setReport(`long frames ${frames.length} (dropped ${dropped})\n${list}\nlaunch ${JSON.stringify(LoomPerformance.launchTimings())}`);
  };
  useSequence([
    [1000, () => busy(150)],
    [1600, take],
  ]);
  return (
    <Screen style={s.root}>
      <View style={s.row}>
        <Button label="stall" onPress={() => busy(150)} />
        <Button label="take" onPress={take} />
      </View>
      <ScrollView>
        <Text style={s.mono}>{report}</Text>
      </ScrollView>
    </Screen>
  );
}

const s = themedSheet(c => StyleSheet.create({
  root: {flex: 1, backgroundColor: c.bg, padding: 16, gap: 8},
  row: {flexDirection: 'row', alignItems: 'center', gap: 8},
  h: {fontWeight: '700', marginTop: 8, color: c.text},
  button: {backgroundColor: c.primary, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 6},
  buttonText: {color: c.onPrimary, fontWeight: '600'},
  follow: {height: 40, backgroundColor: c.card, justifyContent: 'center', paddingHorizontal: 8},
  cellA: {width: 100, height: 40, backgroundColor: c.primary},
  cellB: {width: 100, height: 40, backgroundColor: c.card},
  mono: {fontFamily: 'Menlo', fontSize: 11, color: c.sub},
}));
