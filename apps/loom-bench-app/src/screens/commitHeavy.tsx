// commit-heavy: 200 views; every frame React re-renders 20 of them with new paint props (background
// colour, opacity, border radius), for the per-commit cost of applying props from JS
// (`adb shell dumpsys gfxinfo <package> framestats`). Same on Loom and stock: plain React state.
import React, {memo, useEffect, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {Screen, useScreenReady} from '../components/common';

const COUNT = 200;
const PER_FRAME = 20;
const COLORS = ['#3b82f6', '#ef4444', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899'];

const Cell = memo(function Cell({phase}: {phase: number}) {
  return (
    <View
      style={[
        styles.cell,
        {
          backgroundColor: COLORS[phase % COLORS.length],
          opacity: 0.4 + (phase % 6) * 0.1,
          borderRadius: (phase % 4) * 3,
        },
      ]}
    />
  );
});

export function CommitHeavyScreen() {
  useScreenReady('commit-heavy', true);
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    let handle = 0;
    const step = () => {
      setFrame(f => f + 1);
      handle = requestAnimationFrame(step);
    };
    handle = requestAnimationFrame(step);
    return () => cancelAnimationFrame(handle);
  }, []);
  // Cells change in groups of PER_FRAME, one group per frame: a cell's phase is the last frame its
  // group changed, so the other groups keep their props and React skips them (memo).
  const groups = COUNT / PER_FRAME;
  return (
    <Screen style={styles.grid}>
      {Array.from({length: COUNT}, (_, i) => {
        const group = Math.floor(i / PER_FRAME);
        const lastChange = frame - ((((frame - group) % groups) + groups) % groups);
        return <Cell key={i} phase={Math.max(lastChange, 0) + i} />;
      })}
    </Screen>
  );
}

const styles = StyleSheet.create({
  grid: {flexDirection: 'row', flexWrap: 'wrap', padding: 4},
  cell: {width: 22, height: 22, margin: 2},
});
