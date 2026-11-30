// anim-paint / anim-layout: 60 views, each with its own looping Animated.Value, for per-frame cost on the UI thread
// (`adb shell dumpsys gfxinfo <package> framestats`). Paint: translateX + opacity, native driver (stock's best case).
// Layout: width, JS driver (stock runs it in JavaScript; Loom runs every animation natively).
import React, {useEffect, useRef} from 'react';
import {Animated, Easing, StyleSheet, View} from 'react-native';
import {Screen, useScreenReady} from '../components/common';

const COUNT = 60;

function Cell({index, layout}: {index: number; layout: boolean}) {
  const value = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const duration = 600 + (index % 7) * 90;
    const config = {duration, easing: Easing.inOut(Easing.quad), useNativeDriver: !layout};
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(value, {...config, toValue: 1}),
        Animated.timing(value, {...config, toValue: 0}),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [value, index, layout]);
  const style = layout
    ? {width: value.interpolate({inputRange: [0, 1], outputRange: [8, 40]})}
    : {
        opacity: value.interpolate({inputRange: [0, 1], outputRange: [0.3, 1]}),
        transform: [{translateX: value.interpolate({inputRange: [0, 1], outputRange: [0, 24]})}],
      };
  return <Animated.View style={[styles.cell, style]} />;
}

function Stress({layout}: {layout: boolean}) {
  useScreenReady(layout ? 'anim-layout' : 'anim-paint', true);
  return (
    <Screen style={styles.grid}>
      {Array.from({length: COUNT}, (_, i) => (
        <View key={i} style={styles.slot}>
          <Cell index={i} layout={layout} />
        </View>
      ))}
    </Screen>
  );
}

export const AnimPaintScreen = () => <Stress layout={false} />;
export const AnimLayoutScreen = () => <Stress layout />;

const styles = StyleSheet.create({
  grid: {flexDirection: 'row', flexWrap: 'wrap', padding: 8},
  slot: {width: '16.6%', height: 48, padding: 4},
  cell: {width: 24, height: 24, borderRadius: 6, backgroundColor: '#3b82f6'},
});
