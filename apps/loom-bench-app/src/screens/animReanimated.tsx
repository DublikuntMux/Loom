// anim-reanimated: anim-paint with Reanimated. 60 views, each with its own repeating withTiming driving
// translateX + opacity through useAnimatedStyle, for per-frame UI-thread cost
// (`adb shell dumpsys gfxinfo <package> framestats`).
import React, {useEffect} from 'react';
import {StyleSheet, View} from 'react-native';
import Animated, {
  Easing,
  interpolate,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import {Screen, useScreenReady} from '../components/common';
import {tc, themeColors, themedSheet} from '../theme';

const COUNT = 60;

function Cell({index}: {index: number}) {
  const value = useSharedValue(0);
  useEffect(() => {
    const duration = 600 + (index % 7) * 90;
    // The bench device has animations off (developer options); Reanimated would honor that and not move.
    const timing = withTiming(1, {duration, easing: Easing.inOut(Easing.quad), reduceMotion: ReduceMotion.Never});
    value.value = withRepeat(timing, -1, true, undefined, ReduceMotion.Never);
  }, [value, index]);
  const style = useAnimatedStyle(() => ({
    opacity: interpolate(value.value, [0, 1], [0.3, 1]),
    transform: [{translateX: interpolate(value.value, [0, 1], [0, 24])}],
  }));
  return <Animated.View style={[styles.cell, style]} />;
}

export function AnimReanimatedScreen() {
  useScreenReady('anim-reanimated', true);
  return (
    <Screen style={styles.grid}>
      {Array.from({length: COUNT}, (_, i) => (
        <View key={i} style={styles.slot}>
          <Cell index={i} />
        </View>
      ))}
    </Screen>
  );
}

const styles = themedSheet(c => StyleSheet.create({
  grid: {flexDirection: 'row', flexWrap: 'wrap', padding: 8},
  slot: {width: '16.6%', height: 48, padding: 4},
  cell: {width: 24, height: 24, borderRadius: 6, backgroundColor: c.primary},
}));
