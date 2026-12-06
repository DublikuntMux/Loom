import React, {useState} from 'react';
import {Pressable, ScrollView, Text, TextInput, View} from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import {useScreenReady} from '../components/common';
import {useTheme} from '../theme';

const AnimatedTextInput = Animated.createAnimatedComponent(TextInput);

function Btn({id, label, onPress}: {id: string; label: string; onPress: () => void}) {
  return (
    <Pressable testID={id} onPress={onPress} style={{padding: 10, borderRadius: 8, backgroundColor: '#ddd', alignSelf: 'flex-start'}}>
      <Text>{label}</Text>
    </Pressable>
  );
}

export function ReaLabScreen() {
  useScreenReady('rea-lab', true);
  const {colors} = useTheme();
  const [count, setCount] = useState(0);
  const [items, setItems] = useState([1, 2, 3]);
  const sv = useSharedValue(0);
  const fade = useSharedValue(1);
  const inputProps = useAnimatedProps(() => ({text: `T3:${Math.round(sv.value)}`, defaultValue: `T3:${Math.round(sv.value)}`}) as never);
  const textProps = useAnimatedProps(() => ({text: `T4:${Math.round(sv.value)}`}) as never);
  const fadeStyle = useAnimatedStyle(() => ({opacity: fade.value, color: fade.value > 0.5 ? '#000' : '#f00'}));
  const derived = useDerivedValue(() => `T6:${Math.round(sv.value)}`);
  const derivedProps = useAnimatedProps(() => ({text: derived.value, defaultValue: derived.value}) as never);
  return (
    <ScrollView style={{flex: 1, backgroundColor: colors.bg}} contentContainerStyle={{padding: 16, gap: 10}}>
      <Text testID="rl-info" style={{color: colors.text}}>{`info Text=${String((Text as never as {displayName?: string}).displayName)} AText=${String((Animated.Text as never as {displayName?: string}).displayName)}`}</Text>
      <Btn id="rl-count" label="count++" onPress={() => setCount(c => c + 1)} />
      <Animated.Text testID="rl-t1" style={{color: colors.text}}>{`T1:${count}`}</Animated.Text>
      <Btn id="rl-sv" label="sv += 1 (withTiming)" onPress={() => (sv.value = withTiming(sv.value + 1, {duration: 200}))} />
      <Btn id="rl-fade" label="fade" onPress={() => (fade.value = withTiming(fade.value > 0.5 ? 0.2 : 1, {duration: 300}))} />
      <Animated.Text testID="rl-t2" style={[{color: colors.text}, fadeStyle]}>T2 style</Animated.Text>
      <AnimatedTextInput testID="rl-t3" editable={false} animatedProps={inputProps} defaultValue="T3:0" style={{color: colors.text}} />
      <Animated.Text testID="rl-t4" animatedProps={textProps} style={{color: colors.text}}>
        T4:0
      </Animated.Text>
      <Animated.Text testID="rl-t7" style={{color: colors.text}}>
        {sv as never}
      </Animated.Text>
      <TextInput testID="rl-t8" editable={false} defaultValue="T8:plain" style={{color: colors.text}} />
      <AnimatedTextInput testID="rl-t9" editable={false} defaultValue="T9:animated-no-props" style={{color: colors.text}} />
      <TextInput testID="rl-t10" defaultValue="T10:editable-default" style={{color: colors.text}} />
      <TextInput testID="rl-t11" value="T11:value-noneditable" editable={false} style={{color: colors.text}} />
      <TextInput testID="rl-t12" value="T12:value-editable" onChangeText={() => {}} style={{color: colors.text}} />
      <TextInput testID="rl-t13" defaultValue="T13:bordered" style={{color: '#000', borderWidth: 1, borderColor: '#f00', height: 40, paddingHorizontal: 8}} />
      <TextInput testID="rl-t14" value={`T14:${count}`} onChangeText={() => {}} style={{color: '#000', borderWidth: 1, borderColor: '#00f', height: 40, paddingHorizontal: 8}} />
      <Animated.View layout={LinearTransition.duration(600)}>
        <Animated.Text testID="rl-t5" style={{color: colors.text}}>{`T5:${count}`}</Animated.Text>
      </Animated.View>
      <AnimatedTextInput testID="rl-t6" editable={false} animatedProps={derivedProps} defaultValue="T6:0" style={{color: colors.text}} />
      <View style={{flexDirection: 'row', gap: 8}}>
        <Btn id="rl-add" label="add item" onPress={() => setItems(a => [...a, (a[a.length - 1] ?? 0) + 1])} />
        <Btn id="rl-remove" label="remove first" onPress={() => setItems(a => a.slice(1))} />
      </View>
      <View testID="rl-list">
        {items.map(i => (
          <Animated.View
            key={i}
            testID={`rl-item-${i}`}
            entering={FadeIn.duration(1500)}
            exiting={FadeOut.duration(1500)}
            layout={LinearTransition.duration(1500)}
            style={{height: 48, marginVertical: 4, borderRadius: 8, backgroundColor: '#61dafb', justifyContent: 'center', paddingHorizontal: 12}}>
            <Text>{`item ${i}`}</Text>
          </Animated.View>
        ))}
      </View>
    </ScrollView>
  );
}
