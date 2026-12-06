import React, {useEffect, useRef, useState as reactUseState} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {LoomDevOverlay, loomComponent, useLoomComputed, useLoomSignal} from 'react-native-loom';
import {Screen, Sub, Title, useScreenReady} from '../components/common';
import {getLog, launchConfig, windowStart, windowStop} from '../bench/probe';
import {themedSheet, useTheme} from '../theme';

// A module-level counter: if the row body runs again, this number grows.
let rowBodyRuns = 0;

/** A loomComponent row: title and opacity arrive as signals, so the parent's renders never reach it. */
const SignalRow = loomComponent(function SignalRow(props$: {title: any; opacity: any}) {
  rowBodyRuns++;
  return (
    <View testID="row" style={[styles.row, {opacity: props$.opacity.value}]}>
      <Text testID="row-title" style={styles.rowTitle}>
        {props$.title}
      </Text>
      <Text testID="row-runs" style={styles.rowSub}>{`row body runs: ${rowBodyRuns}`}</Text>
    </View>
  );
});

/**
 * `count` and `doubled` are read in JSX, so they are bindings (no render); `big` is read in the body to pick
 * an element, so this component renders again when it flips (the compiler tracks that read).
 */
function CounterCard() {
  const {colors} = useTheme();
  const count = useLoomSignal(0);
  const doubled = useLoomComputed(() => count.value * 2);
  const big = useLoomComputed(() => count.value > 3);
  const renders = useRef(0);
  renders.current++;
  return (
    <View style={styles.card} testID="counter-card">
      <Sub>useLoomSignal + binding</Sub>
      <View style={styles.line}>
        <Text style={styles.label}>count</Text>
        <Text testID="count" style={[styles.value, {color: colors.text}]}>
          {count.value}
        </Text>
        <Text style={styles.label}>renders</Text>
        <Text testID="renders" style={[styles.value, {color: colors.text}]}>
          {`${renders.current}`}
        </Text>
        <Text style={styles.label}>doubled</Text>
        <Text testID="doubled" style={[styles.value, {color: colors.text}]}>
          {doubled.value}
        </Text>
      </View>
      <Pressable testID="inc" style={styles.button} onPress={() => (count.value += 1)}>
        <Text style={styles.buttonText}>+1</Text>
      </Pressable>
      <View style={styles.bigRow}>{big.value ? <Text testID="big">big</Text> : null}</View>
    </View>
  );
}

/** Display-only state: no render-body read at all, so the component renders once. */
function DisplayOnlyCard() {
  const {colors} = useTheme();
  const count = useLoomSignal(0);
  const renders = useRef(0);
  renders.current++;
  return (
    <View style={styles.card} testID="plain-card">
      <Sub>useLoomSignal, display only</Sub>
      <View style={styles.line}>
        <Text style={styles.label}>count</Text>
        <Text testID="plain-count" style={[styles.value, {color: colors.text}]}>
          {count}
        </Text>
        <Text style={styles.label}>renders</Text>
        <Text testID="plain-renders" style={[styles.value, {color: colors.text}]}>
          {`${renders.current}`}
        </Text>
      </View>
      <Pressable testID="plain-inc" style={styles.button} onPress={() => (count.value += 1)}>
        <Text style={styles.buttonText}>+1</Text>
      </Pressable>
    </View>
  );
}

/** Bound styles, native and JS paths: the swatch opacity changes with taps, never with a render. */
function FadeCard() {
  const {colors} = useTheme();
  const fadeNative = useLoomSignal(1, {native: true});
  const fadeJs = useLoomSignal(1);
  return (
    <View style={styles.card} testID="fade-card">
      <Sub>Bound style (opacity)</Sub>
      <View style={styles.line}>
        <View testID="fade-native" style={[styles.swatch, {backgroundColor: colors.accent, opacity: fadeNative.value}]} />
        <Pressable
          testID="fade-native-toggle"
          style={styles.button}
          onPress={() => (fadeNative.value = fadeNative.peek() === 1 ? 0.25 : 1)}>
          <Text style={styles.buttonText}>fade native</Text>
        </Pressable>
        <View testID="fade-js" style={[styles.swatch, {backgroundColor: colors.primary, opacity: fadeJs.value}]} />
        <Pressable testID="fade-js-toggle" style={styles.button} onPress={() => (fadeJs.value = fadeJs.peek() === 1 ? 0.25 : 1)}>
          <Text style={styles.buttonText}>fade js</Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * The loomComponent row and its parent. The parent passes plain values (`title.peek()`), so the row's
 * props signals hold values, not signals; `tick` is ordinary React state and is what makes the parent
 * re-render, and each of those renders only writes the row's signals.
 */
function RowCard() {
  const title = useLoomSignal('row A');
  const opacity = useLoomSignal(1);
  const [tick, setTick] = reactUseState(0);
  const parent = useRef(0);
  parent.current++;
  return (
    <View style={styles.card} testID="row-card">
      <Sub>loomComponent (body runs once)</Sub>
      <SignalRow title={title.peek()} opacity={opacity.peek()} />
      <View style={styles.line}>
        <Text testID="parent-renders" style={styles.label}>{`parent renders: ${parent.current}`}</Text>
        <Text testID="parent-ticks" style={styles.label}>{`toggles: ${tick}`}</Text>
        <Pressable
          testID="row-toggle"
          style={styles.button}
          onPress={() => {
            title.value = title.peek() === 'row A' ? 'row B' : 'row A';
            opacity.value = opacity.peek() === 1 ? 0.4 : 1;
            setTick(v => v + 1);
          }}>
          <Text style={styles.buttonText}>row B</Text>
        </Pressable>
      </View>
    </View>
  );
}

// ---- the 200-node perf experiment: A = React state, B = JS binding, C = native binding ----------

const PERF_NODES = 200;
const PERF_MS = 5000;
const PERF_VARIANTS = new Set(['A', 'B', 'C']);
// A launch arg picks the variant: `-BenchNetwork A|B|C` on iOS, `--es network A|B|C` on Android.
const PERF_VARIANT = PERF_VARIANTS.has((launchConfig.network ?? '').toUpperCase())
  ? (launchConfig.network as string).toUpperCase()
  : null;

function PerfRun({variant}: {variant: 'A' | 'B' | 'C'}) {
  const [reactOpacity, setReactOpacity] = reactUseState(1);
  const jsOpacity = useLoomSignal(1);
  const nativeOpacity = useLoomSignal(1, {native: true});
  const result = useLoomSignal('');

  useEffect(() => {
    const label = `signals-${variant}`;
    const setter =
      variant === 'A'
        ? (v: number) => setReactOpacity(v)
        : variant === 'B'
          ? (v: number) => (jsOpacity.value = v)
          : (v: number) => (nativeOpacity.value = v);
    let frame = 0;
    let stopped = false;
    const start = Date.now();
    windowStart(label);
    const tick = () => {
      if (stopped) {
        return;
      }
      frame++;
      setter(0.4 + 0.6 * Math.abs(Math.sin(frame / 12)));
      if (Date.now() - start < PERF_MS) {
        requestAnimationFrame(tick);
        return;
      }
      stopped = true;
      windowStop(label);
      // The probe logs frames/cpu; show them on screen so the harness can read them here.
      setTimeout(() => {
        const lines = getLog().filter(line => line.includes(`label=${label}`));
        result.value = lines.join(' | ');
      }, 400);
    };
    requestAnimationFrame(tick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // One signal for every node of the signal arms (`bound.value` is bound); the React arm reads its state.
  const bound = variant === 'B' ? jsOpacity : nativeOpacity;
  const nodes = [];
  for (let i = 0; i < PERF_NODES; i++) {
    const testID = i === 0 ? 'perf-node-0' : undefined;
    nodes.push(
      variant === 'A' ? (
        <View key={i} testID={testID} style={[styles.perfNode, {opacity: reactOpacity}]} />
      ) : (
        <View key={i} testID={testID} style={[styles.perfNode, {opacity: bound.value}]} />
      ),
    );
  }
  return (
    <View style={styles.card} testID="perf-card">
      <Sub>{`Perf ${variant}: ${PERF_NODES} views, one bound opacity, 5s of rAF`}</Sub>
      <Text testID="perf-variant" style={styles.label}>{`variant ${variant}`}</Text>
      <View style={styles.nodes}>{nodes}</View>
      <Text testID="perf-result" style={styles.mono}>
        {result.value || 'running'}
      </Text>
    </View>
  );
}

/** Innocent uses of a signal that must never throw (the throwing conversions are only for `${sig}`, `sig > 3`). */
function Holder(props: {sig: any}) {
  return <Text style={styles.rowSub}>{'holds a signal as a prop'}</Text>;
}

function InnocentCard() {
  const sig = useLoomSignal(7, {name: 'innocent'});
  const [result, setResult] = reactUseState('not run');
  const run = () => {
    const steps: Array<[string, () => void]> = [
      ['console.log(sig)', () => console.log(sig)],
      ['console.log({sig})', () => console.log({sig})],
      ['JSON.stringify(sig)', () => void JSON.stringify(sig)],
      ['JSON.stringify({sig})', () => void JSON.stringify({sig})],
      ['console.error(props with sig)', () => console.error('props hold a signal', {props: {sig}})],
      ['console.warn(props with sig)', () => console.warn('props hold a signal', {props: {sig}})],
    ];
    const failed: string[] = [];
    for (const [label, fn] of steps) {
      try {
        fn();
      } catch (error) {
        failed.push(label + ': ' + String(error).slice(0, 60));
      }
    }
    setResult(failed.length === 0 ? 'innocent uses: all ok' : 'FAILED ' + failed.join(' | '));
  };
  return (
    <View style={styles.card}>
      <Sub>Innocent uses of a signal (log, stringify, LogBox)</Sub>
      <Holder sig={sig} />
      <Pressable testID="innocent-run" onPress={run}>
        <Text style={styles.label}>run</Text>
      </Pressable>
      <Text testID="innocent-result" style={styles.mono}>{result}</Text>
    </View>
  );
}

export function SignalsScreen() {
  useScreenReady('signals', true);
  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <Title>Signals</Title>
        <Sub>Loom signals: state that updates the host without a render.</Sub>
        <CounterCard />
        <DisplayOnlyCard />
        <FadeCard />
        <RowCard />
        <InnocentCard />
        {PERF_VARIANT ? <PerfRun variant={PERF_VARIANT as 'A' | 'B' | 'C'} /> : null}
      </ScrollView>
      <LoomDevOverlay bottom={96} />
    </Screen>
  );
}

const styles = themedSheet(c => StyleSheet.create({
  perfNode: {width: 6, height: 6, margin: 1, backgroundColor: c.primary},
  content: {padding: 12, gap: 12},
  card: {borderRadius: 12, padding: 12, backgroundColor: c.card, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, gap: 6},
  line: {flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8},
  bigRow: {minHeight: 18},
  label: {fontSize: 12, color: c.sub},
  value: {fontSize: 15, fontWeight: '600'},
  mono: {fontSize: 10, color: c.sub},
  button: {alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: c.brandSoft},
  buttonText: {fontSize: 13, color: c.primary, fontWeight: '600'},
  swatch: {width: 36, height: 24, borderRadius: 4},
  nodes: {flexDirection: 'row', flexWrap: 'wrap'},
  row: {borderRadius: 10, padding: 10, gap: 2, backgroundColor: c.bg, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border},
  rowTitle: {fontSize: 15, color: c.text},
  rowSub: {fontSize: 12, color: c.sub},
}));
