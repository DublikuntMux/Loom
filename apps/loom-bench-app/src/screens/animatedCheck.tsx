// animated: React Native's Animated on Loom, end to end. Every animation runs natively (C++ Native Animated on the
// shared animation backend), whatever `useNativeDriver` says. On mount it runs a fixed script and logs
// `[bench] animated <case> ok|FAIL ...` lines, then `[bench] animated done <passed>/<total>`.
import React, {useEffect, useRef} from 'react';
import {Animated, Easing, ScrollView, StyleSheet, Text, View} from 'react-native';
import Reanimated, {useAnimatedStyle, useSharedValue, withTiming} from 'react-native-reanimated';
import {Screen, useScreenReady} from '../components/common';
import {log} from '../bench/probe';

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const run = (anim: Animated.CompositeAnimation) =>
  new Promise<{finished: boolean}>(resolve => anim.start(result => resolve(result)));
const valueOf = (value: Animated.Value): number => (value as any).__getValue();
type ViewRef = React.ComponentRef<typeof View>;

// Renders of the component that owns the dragged view: a gesture-style `setValue` stream must not render it.
let dragRenders = 0;
function Dragged({x, box}: {x: Animated.Value; box: React.RefObject<ViewRef | null>}) {
  dragRenders++;
  return <Animated.View ref={box} style={[styles.knob, {transform: [{translateX: x}]}]} />;
}

export function AnimatedCheckScreen() {
  const opacity = useRef(new Animated.Value(0)).current;
  const width = useRef(new Animated.Value(40)).current;
  const color = useRef(new Animated.Value(0)).current;
  const spin = useRef(new Animated.Value(0)).current;
  const spring = useRef(new Animated.Value(0)).current;
  const drag = useRef(new Animated.Value(0)).current;
  const jsScrollY = useRef(new Animated.Value(0)).current;
  const nativeScrollY = useRef(new Animated.Value(0)).current;
  const bar = useRef<ViewRef>(null);
  const knob = useRef<ViewRef>(null);
  const jsScroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const nativeScroll = useRef<any>(null);
  const listeners = useRef({js: 0, native: 0}).current;
  const probeView = useRef<any>(null);
  const [, forceProbe] = React.useState(0);
  const reX = useSharedValue(0);
  const reStyle = useAnimatedStyle(() => ({transform: [{translateX: reX.value}]}));
  const reBox = useRef<ViewRef>(null);
  const shared = useRef(new Animated.Value(0)).current;
  const sharedBox = useRef<ViewRef>(null);
  // Ready on mount: a case that never finishes must not hold the splash.
  useScreenReady('animated', true);

  useEffect(() => {
    let passed = 0;
    let total = 0;
    const check = (name: string, ok: boolean, detail = '') => {
      total++;
      if (ok) passed++;
      log(`[bench] animated ${name} ${ok ? 'ok' : 'FAIL'}${detail ? ' ' + detail : ''}`);
    };
    const measure = (ref: React.RefObject<ViewRef | null>) =>
      new Promise<{x: number; w: number}>(resolve => ref.current?.measure((_x: number, _y: number, w: number, _h: number, pageX: number) => resolve({x: pageX, w})));

    (async () => {
      // Past the screen's first mount (long in a debug build on a low-end phone).
      await wait(1000);

      // 1. A JS-driver config runs natively; finish callback, final value, async listener.
      let ticks = 0;
      let last = -1;
      let firstTick = 0;
      let lastTick = 0;
      const id = opacity.addListener(({value}) => {
        ticks++;
        last = value;
        lastTick = Date.now();
        if (!firstTick) firstTick = lastTick;
      });
      const fade = Animated.timing(opacity, {toValue: 1, duration: 400, easing: Easing.inOut(Easing.quad), useNativeDriver: false});
      check('forced-native', (fade as any)._isUsingNativeDriver() === true);
      const t0 = Date.now();
      const r1 = await run(fade);
      check('timing-finish', r1.finished && Math.abs(valueOf(opacity) - 1) < 1e-6, `elapsed=${Date.now() - t0}ms firstTick=${firstTick - t0}ms lastTick=${lastTick - t0}ms`);
      await wait(50);
      check('listener', ticks > 0 && Math.abs(last - 1) < 1e-6, `ticks=${ticks} last=${last}`);
      opacity.removeListener(id);

      // 2. stopAnimation mid-flight reports the native value, and __getValue agrees.
      opacity.setValue(0);
      const s0 = Date.now();
      Animated.timing(opacity, {toValue: 1, duration: 1000, easing: Easing.linear, useNativeDriver: true}).start();
      await wait(400);
      const s1 = Date.now();
      const stopped = await new Promise<number>(resolve => opacity.stopAnimation(v => resolve(v)));
      const s2 = Date.now();
      check('stop-value', stopped > 0.1 && stopped < 0.9 && Math.abs(valueOf(opacity) - stopped) < 1e-6, `stopped=${stopped.toFixed(3)} stopAt=${s1 - s0}ms reply=${s2 - s1}ms`);

      // 3. A layout prop animates natively; layout follows mid-flight and at the end.
      Animated.timing(width, {toValue: 240, duration: 600, easing: Easing.linear, useNativeDriver: false}).start();
      await wait(300);
      const mid = (await measure(bar)).w;
      await wait(500);
      const end = (await measure(bar)).w;
      check('layout-width', mid > 60 && mid < 230 && Math.abs(end - 240) < 1, `mid=${mid.toFixed(1)} end=${end.toFixed(1)}`);

      // 4. Color interpolation, rotation, spring, sequence/parallel, loop (with its finish callback).
      const r4 = await run(
        Animated.parallel([
          Animated.timing(color, {toValue: 1, duration: 300, useNativeDriver: false}),
          Animated.sequence([
            Animated.timing(spin, {toValue: 0.5, duration: 150, useNativeDriver: false}),
            Animated.timing(spin, {toValue: 1, duration: 150, useNativeDriver: false}),
          ]),
        ]),
      );
      check('parallel-sequence', r4.finished && valueOf(color) === 1 && valueOf(spin) === 1);
      const r5 = await run(Animated.spring(spring, {toValue: 1, useNativeDriver: false}));
      check('spring', r5.finished && Math.abs(valueOf(spring) - 1) < 1e-3);
      spin.setValue(0);
      const r6 = await run(Animated.loop(Animated.timing(spin, {toValue: 1, duration: 100, useNativeDriver: false}), {iterations: 3}));
      check('loop', r6.finished);

      // 5. A gesture-style stream of setValue (a PanResponder drag): the view moves, its owner does not render.
      const before = await measure(knob);
      const rendersBefore = dragRenders;
      for (let i = 1; i <= 20; i++) {
        drag.setValue(i * 5);
        await wait(16);
      }
      await wait(100);
      const after = await measure(knob);
      check('setValue-stream', Math.abs(after.x - before.x - 100) < 1 && dragRenders === rendersBefore, `moved=${(after.x - before.x).toFixed(1)} renders=${dragRenders - rendersBefore}`);
      const r8 = await run(Animated.spring(drag, {toValue: 0, useNativeDriver: false}));
      const back = await measure(knob);
      check('spring-back', r8.finished && Math.abs(back.x - before.x) < 1, `x=${(back.x - before.x).toFixed(1)}`);

      // 6. A JS-driven Animated.event on a plain ScrollView is a function; its value drives the header natively.
      jsScroll.current?.scrollTo({y: 120, animated: false});
      await wait(300);
      check('js-event-plain-scrollview', Math.abs(valueOf(jsScrollY) - 120) < 1 && listeners.js > 0, `y=${valueOf(jsScrollY)} listener=${listeners.js}`);

      // 7. A native Animated.event on Animated.ScrollView: native writes the value, the JS listener still runs.
      nativeScroll.current?.scrollTo({y: 90, animated: false});
      await wait(300);
      check('native-event', Math.abs(valueOf(nativeScrollY) - 90) < 1 && listeners.native > 0, `y=${valueOf(nativeScrollY)} listener=${listeners.native}`);

      // 8. __getValue() mid-animation with no listener reads native's current value.
      const probe = new Animated.Value(0);
      const probeStyle = {transform: [{translateX: probe.interpolate({inputRange: [0, 1000], outputRange: [0, 100]})}]};
      probeView.current = probeStyle;
      forceProbe(n => n + 1);
      await wait(100);
      const p0 = Date.now();
      Animated.timing(probe, {toValue: 1000, duration: 1000, easing: Easing.linear, useNativeDriver: false}).start();
      const reads: Array<[number, number]> = [];
      for (let i = 0; i < 5; i++) {
        await wait(120);
        reads.push([Date.now() - p0, valueOf(probe)]);
      }
      const rising = reads.every((r, i) => i === 0 || r[1] > reads[i - 1][1]);
      // Value tracks elapsed time (linear, 1 per ms), within the start latency and a frame or two.
      const near = reads.every(([t, v]) => v > 0 && v <= t + 1 && t - v < 120);
      check('read-mid-animation', rising && near, reads.map(([t, v]) => `${t}ms:${v.toFixed(0)}`).join(' '));
      const N = 10000;
      const r0 = (globalThis as any).performance.now();
      let sum = 0;
      for (let i = 0; i < N; i++) sum += valueOf(probe);
      const perRead = (((globalThis as any).performance.now() - r0) * 1000) / N;
      const lastRead = valueOf(probe);
      const stoppedAt = await new Promise<number>(resolve => probe.stopAnimation(v => resolve(v)));
      check('read-then-stop', sum > 0 && stoppedAt >= lastRead && stoppedAt - lastRead < 60 && valueOf(probe) === stoppedAt, `read=${lastRead.toFixed(1)} stopped=${stoppedAt.toFixed(1)} cost=${perRead.toFixed(2)}us/read`);

      // 9. Reanimated and Animated on the shared animation backend at the same time.
      const reBefore = (await measure(reBox)).x;
      const sharedBefore = (await measure(sharedBox)).x;
      reX.value = withTiming(80, {duration: 300});
      const r9 = await run(Animated.timing(shared, {toValue: 80, duration: 300, useNativeDriver: false}));
      await wait(150);
      const reMoved = (await measure(reBox)).x - reBefore;
      const sharedMoved = (await measure(sharedBox)).x - sharedBefore;
      check('with-reanimated', r9.finished && Math.abs(reMoved - 80) < 1 && Math.abs(sharedMoved - 80) < 1, `reanimated=${reMoved.toFixed(1)} animated=${sharedMoved.toFixed(1)}`);

      log(`[bench] animated done ${passed}/${total}`);
    })();
  }, []);

  const rows = Array.from({length: 20}, (_, i) => (
    <Text key={i} style={styles.row}>{'row ' + i}</Text>
  ));
  return (
    <Screen style={styles.screen}>
      <View style={styles.line}>
        <Animated.View style={[styles.square, {opacity}]} />
        <Animated.View
          style={[
            styles.square,
            {
              backgroundColor: color.interpolate({inputRange: [0, 1], outputRange: ['rgb(220, 40, 40)', 'rgb(40, 120, 220)']}),
              transform: [
                {rotate: spin.interpolate({inputRange: [0, 1], outputRange: ['0deg', '360deg']})},
                {scale: spring.interpolate({inputRange: [0, 1], outputRange: [0.5, 1]})},
              ],
            },
          ]}
        />
      </View>
      <Animated.View ref={bar} style={[styles.bar, {width}]} />
      <Dragged x={drag} box={knob} />
      {probeView.current ? <Animated.View style={[styles.knob, probeView.current]} /> : null}
      <View style={styles.line}>
        <Reanimated.View ref={reBox as any} style={[styles.knob, reStyle]} />
        <Animated.View ref={sharedBox} style={[styles.knob, {transform: [{translateX: shared}]}]} />
      </View>
      <Animated.View style={[styles.header, {transform: [{translateX: jsScrollY.interpolate({inputRange: [0, 200], outputRange: [0, 100], extrapolate: 'clamp'})}]}]} />
      <ScrollView
        ref={jsScroll}
        style={styles.scroll}
        scrollEventThrottle={16}
        onScroll={Animated.event([{nativeEvent: {contentOffset: {y: jsScrollY}}}], {useNativeDriver: false, listener: () => listeners.js++})}>
        {rows}
      </ScrollView>
      <Animated.View style={[styles.header, {transform: [{translateX: nativeScrollY.interpolate({inputRange: [0, 200], outputRange: [0, 100], extrapolate: 'clamp'})}]}]} />
      <Animated.ScrollView
        ref={nativeScroll}
        style={styles.scroll}
        scrollEventThrottle={16}
        onScroll={Animated.event([{nativeEvent: {contentOffset: {y: nativeScrollY}}}], {useNativeDriver: true, listener: () => listeners.native++})}>
        {rows}
      </Animated.ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: {padding: 16, gap: 8},
  line: {flexDirection: 'row', gap: 8},
  square: {width: 48, height: 48, backgroundColor: '#3b82f6'},
  bar: {height: 16, backgroundColor: '#10b981'},
  knob: {width: 32, height: 32, borderRadius: 16, backgroundColor: '#8b5cf6'},
  header: {width: 60, height: 16, backgroundColor: '#f59e0b'},
  scroll: {height: 100, flexGrow: 0},
  row: {height: 32, fontSize: 14},
});
