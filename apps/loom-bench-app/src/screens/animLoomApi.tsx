// anim-loom-api: anim-paint driven from C++ through Loom's library API (the example library's animate():
// one typed Props per view written in place, one updateAnimatedFrame per frame). On Fabric the same driver
// goes through React Native's animation backend, when it has one.
import React, {useEffect, useRef, useState} from 'react';
import {findNodeHandle, StyleSheet, Text, View} from 'react-native';
import {animate, animateText, measure, stopAnimating} from 'react-native-loom-example-library';
import {Screen, useScreenReady} from '../components/common';
import {tc, themeColors, themedSheet} from '../theme';

const COUNT = 60;

export function AnimLoomApiScreen() {
  const refs = useRef<Array<React.ElementRef<typeof View> | null>>([]);
  useScreenReady('anim-loom-api', true);
  useEffect(() => {
    const tags = refs.current.map(view => (view ? findNodeHandle(view) : null)).filter((tag): tag is number => tag != null);
    const started = animate(tags);
    console.log(`[bench] anim-loom-api started=${started} views=${tags.length}`);
    return () => stopAnimating();
  }, []);
  return (
    <Screen style={styles.grid}>
      {Array.from({length: COUNT}, (_, i) => (
        <View key={i} style={styles.slot}>
          <View ref={view => { refs.current[i] = view; }} style={styles.cell} collapsable={false} />
        </View>
      ))}
    </Screen>
  );
}

const styles = themedSheet(c => StyleSheet.create({
  grid: {flexDirection: 'row', flexWrap: 'wrap', padding: 8},
  slot: {width: '16.6%', height: 48, padding: 4},
  cell: {width: 24, height: 24, borderRadius: 6, backgroundColor: c.primary},
  textRoot: {padding: 16},
  status: {color: c.sub, fontSize: 12, marginBottom: 16},
  // The counter is shrink-wrapped and a marker follows it: a stale width shows as a gap or an overlap.
  row: {flexDirection: 'row', alignItems: 'center'},
  counter: {color: c.primary, fontSize: 32, fontWeight: '700'},
  marker: {width: 16, height: 16, borderRadius: 8, marginLeft: 8, backgroundColor: '#22c55e'},
}));

// anim-text: a counter written into a Text from C++ through React Native's animation backend
// (`AnimatedPropsBuilder::setText`, the example library's animateText()). The text grows from 1 to 4 digits,
// so the renderer must measure it again: the status line reads the Text's width from native layout and counts
// how often it changed. JS never renders the counter.
export function AnimTextScreen() {
  const textRef = useRef<any>(null);
  const [status, setStatus] = useState('starting');
  useScreenReady('anim-text', true);
  useEffect(() => {
    const tag = textRef.current ? findNodeHandle(textRef.current) : null;
    const started = tag != null && typeof animateText === 'function' && animateText(tag, 100);
    const widths = new Set<number>();
    let last = -1;
    let changes = 0;
    const timer = setInterval(() => {
      const frame = tag != null ? measure(tag) : null;
      const width = frame ? Math.round(frame.width) : -1;
      if (width !== last) {
        changes += last >= 0 ? 1 : 0;
        last = width;
      }
      widths.add(width);
      const line = `text started=${started} width ${width} changes ${changes} widths ${widths.size}`;
      setStatus(line);
      console.log(`[bench] anim-text ${line}`);
    }, 250);
    return () => {
      clearInterval(timer);
      stopAnimating();
    };
  }, []);
  return (
    <Screen style={styles.textRoot}>
      <Text testID="anim-text-status" accessibilityLabel={status} style={styles.status}>
        {status}
      </Text>
      <View style={styles.row}>
        <Text ref={textRef} testID="anim-text-counter" style={styles.counter}>
          count 0
        </Text>
        <View style={styles.marker} />
      </View>
    </Screen>
  );
}
