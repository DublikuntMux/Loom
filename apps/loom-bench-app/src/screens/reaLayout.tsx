import React, {useState} from 'react';
import {Pressable, Text, View} from 'react-native';
import Animated, {FadeIn, FadeOut, LinearTransition, SlideInLeft, SlideOutRight, ZoomIn} from 'react-native-reanimated';
import {useScreenReady} from '../components/common';
import {useTheme} from '../theme';

function Btn({label, onPress}: {label: string; onPress: () => void}) {
  return (
    <Pressable onPress={onPress} style={{padding: 8, borderRadius: 8, backgroundColor: '#ddd'}}>
      <Text>{label}</Text>
    </Pressable>
  );
}

export function ReaLayoutScreen() {
  useScreenReady('rea-layout', true);
  const {colors} = useTheme();
  const [items, setItems] = useState([1, 2]);
  const [showB, setShowB] = useState(true);
  const [wide, setWide] = useState(false);
  const [showC, setShowC] = useState(true);
  return (
    <View style={{flex: 1, backgroundColor: colors.bg, padding: 16, gap: 10}}>
      <View style={{flexDirection: 'row', gap: 8}}>
        <Btn label="add" onPress={() => setItems(list => [...list, (list[list.length - 1] ?? 0) + 1])} />
        <Btn label="remove" onPress={() => setItems(list => list.slice(1))} />
        <Btn label="toggleB" onPress={() => setShowB(v => !v)} />
        <Btn label="widen" onPress={() => setWide(v => !v)} />
        <Btn label="toggleC" onPress={() => setShowC(v => !v)} />
      </View>
      <View style={{height: 150}}>
        {items.map(i => (
          <Animated.View key={i} entering={FadeIn.duration(1600)} exiting={FadeOut.duration(1600)} layout={LinearTransition.duration(1600)} style={{height: 34, marginBottom: 6, borderRadius: 8, backgroundColor: '#61dafb', justifyContent: 'center', paddingLeft: 10}}>
            <Text>item {i}</Text>
          </Animated.View>
        ))}
      </View>
      <View style={{height: 44}}>
        {showB && (
          <Animated.View entering={SlideInLeft.duration(1600)} exiting={SlideOutRight.duration(1600)} style={{height: 40, width: 160, borderRadius: 8, backgroundColor: '#ef476f'}} />
        )}
      </View>
      <Animated.View layout={LinearTransition.duration(1600)} style={{height: 40, width: wide ? 300 : 120, borderRadius: 8, backgroundColor: '#06d6a0'}} />
      <View style={{height: 50}}>
        {showC && <Animated.View entering={ZoomIn.duration(1600)} style={{height: 44, width: 44, borderRadius: 22, backgroundColor: '#ffd166'}} />}
      </View>
    </View>
  );
}
