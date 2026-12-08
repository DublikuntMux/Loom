/**
 * React Native's ActivityIndicator: a small and a large one mount the platform's own spinner (iOS: the
 * ActivityIndicatorView component, Android: AndroidProgressBar) at the sizes React Native gives them.
 */
import React, {useEffect, useRef} from 'react';
import {ActivityIndicator, View} from 'react-native';
import {near, report, wait} from '../report';

const size = (ref: {current: any}) =>
  new Promise<[number, number]>(r => (ref.current ? ref.current.measure((_x: number, _y: number, w: number, h: number) => r([w, h])) : r([-1, -1])));

export default function ActivityIndicatorScreen() {
  const small = useRef<any>(null);
  const large = useRef<any>(null);
  useEffect(() => {
    (async () => {
      await wait(800);
      const s = await size(small);
      const l = await size(large);
      report('react-native ActivityIndicator', {
        small: `${s[0]}x${s[1]}`,
        large: `${l[0]}x${l[1]}`,
        smallSized: near(s[0], 20) && near(s[1], 20),
        largeSized: near(l[0], 36) && near(l[1], 36),
      });
    })();
  }, []);
  return (
    <View style={{padding: 24, flexDirection: 'row', gap: 24}}>
      <ActivityIndicator ref={small} size="small" />
      <ActivityIndicator ref={large} size="large" color="#0a84ff" />
    </View>
  );
}
