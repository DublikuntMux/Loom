// trackcost: what render tracking costs a component, on a device. 300 components per arm (trackcostArms.js): no hook,
// a useState slot, the previous useSyncExternalStore tracker and the light useReducer tracker, each with and without a
// signal read. Rounds alternate the arms (the phone drifts with heat); each prints medians as `[bench] trackcost ...`:
//   mount    setState that mounts the 300, to their layout effects (render + commit, JS thread)
//   update   a parent render that gives all 300 a new prop
//   signal   (reading arms) one signal write that all 300 read, to their layout effects
import React, {useLayoutEffect, useState} from 'react';
import {View} from 'react-native';
import {Screen, useScreenReady} from '../components/common';
import {log} from '../bench/probe';

const {ARMS, commits, shared} = require('./trackcostArms');

const N = 300;
const ROUNDS = 5;
const REPEATS = 8;
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

let control: {mount: (arm: string | null) => void; tick: () => void} | null = null;

function Host() {
  const [arm, setArm] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  control = {mount: setArm, tick: () => setTick(t => t + 1)};
  useLayoutEffect(() => {
    commits.last = performance.now();
  });
  if (arm === null) {
    return null;
  }
  const Arm = (ARMS as Record<string, React.ComponentType<{tick: number}>>)[arm];
  const cells = [];
  for (let i = 0; i < N; i++) {
    cells.push(<Arm key={i} tick={tick} />);
  }
  return <View>{cells}</View>;
}

async function measure(arm: string, results: Record<string, {mount: number[]; update: number[]; signal: number[]}>) {
  const r = (results[arm] ??= {mount: [], update: [], signal: []});
  for (let i = 0; i < REPEATS; i++) {
    let start = performance.now();
    control!.mount(arm);
    await wait(300);
    r.mount.push(commits.last - start);
    start = performance.now();
    control!.tick();
    await wait(200);
    r.update.push(commits.last - start);
    if (arm.endsWith('-read')) {
      start = performance.now();
      shared.value = shared.peek() + 1;
      await wait(200);
      r.signal.push(commits.last - start);
    }
    control!.mount(null);
    await wait(150);
  }
}

export function TrackCostScreen() {
  useScreenReady('trackcost', true);
  React.useEffect(() => {
    (async () => {
      await wait(800);
      const results: Record<string, {mount: number[]; update: number[]; signal: number[]}> = {};
      const arms = Object.keys(ARMS);
      for (let round = 0; round < ROUNDS; round++) {
        for (const arm of round % 2 === 0 ? arms : [...arms].reverse()) {
          await measure(arm, results);
        }
      }
      for (const arm of arms) {
        const r = results[arm];
        log(
          `[bench] trackcost ${arm} n=${N} mount=${median(r.mount).toFixed(2)}ms update=${median(r.update).toFixed(2)}ms` +
            (r.signal.length > 0 ? ` signal=${median(r.signal).toFixed(2)}ms` : ''),
        );
      }
      log('[bench] trackcost done');
    })();
  }, []);
  return (
    <Screen>
      <Host />
    </Screen>
  );
}
