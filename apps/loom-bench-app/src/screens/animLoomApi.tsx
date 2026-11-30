// anim-loom-api: anim-paint driven from C++ through Loom's library API (the example library's animate():
// one typed Props per view written in place, one updateAnimatedFrame per frame). On Fabric the same driver
// goes through React Native's animation backend, when it has one.
import React, {useEffect, useRef} from 'react';
import {findNodeHandle, StyleSheet, View} from 'react-native';
import {animate, stopAnimating} from 'react-native-loom-example-library';
import {Screen, useScreenReady} from '../components/common';

const COUNT = 60;

export function AnimLoomApiScreen() {
  const refs = useRef<Array<View | null>>([]);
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

const styles = StyleSheet.create({
  grid: {flexDirection: 'row', flexWrap: 'wrap', padding: 8},
  slot: {width: '16.6%', height: 48, padding: 4},
  cell: {width: 24, height: 24, borderRadius: 6, backgroundColor: '#3b82f6'},
});
