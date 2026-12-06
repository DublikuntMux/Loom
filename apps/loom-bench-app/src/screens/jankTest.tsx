import React, {useEffect, useState} from 'react';
import {Pressable, Text, View} from 'react-native';
import {useScreenReady} from '../components/common';
import {themeColors, tc} from '../theme';

function busy(ms: number) {
  const end = Date.now() + ms;
  while (Date.now() < end) {}
}

// Triggers each kind of jank report.
export function JankTestScreen() {
  useScreenReady('jank-test', true);
  const [many, setMany] = useState(0);
  useEffect(() => {
    const id = setTimeout(function slowTimer() {
      busy(300);
    }, 1500);
    return () => clearTimeout(id);
  }, []);
  return (
    <View style={{flex: 1, padding: 16, gap: 12, backgroundColor: themeColors().bg}}>
      <Pressable testID="busy-press" onPress={function slowPress() { busy(250); }} style={{padding: 16, backgroundColor: themeColors().card, borderRadius: 12}}>
        <Text style={tc()}>Busy press</Text>
      </Pressable>
      <Pressable testID="many" onPress={() => setMany(m => (m ? 0 : 4000))} style={{padding: 16, backgroundColor: themeColors().card, borderRadius: 12}}>
        <Text style={tc()}>Toggle 4000 views</Text>
      </Pressable>
      <View style={{flexDirection: 'row', flexWrap: 'wrap'}}>
        {Array.from({length: many}, (_, i) => (
          <View key={i} style={{width: 4, height: 4, margin: 1, backgroundColor: i % 2 ? 'red' : 'blue'}} />
        ))}
      </View>
    </View>
  );
}

// Native sources driving layout, props, conditions, smoothing, listeners and gestures.
import {useScrollSource, useGestureSource, usePanSource, usePointerSource} from 'react-native-loom';
import {Animated, FlatList, Image, ScrollView} from 'react-native';
export function SourceLayoutScreen() {
  useScreenReady('source-layout', true);
  const scroll = useScrollSource();
  const gesture = useGestureSource({release: 'stay'});
  const [gs, setGs] = useState('');
  const ref = React.useRef<any>(null);
  const [past, setPast] = useState(false);
  const [held, setHeld] = useState('none');
  const drag = usePanSource({release: 'stay'});
  const pointer = usePointerSource();
  const [vel, setVel] = useState('');
  useEffect(() => {
    let maxF = 0;
    const a = drag.vx.addListener(v => {
      maxF = Math.max(maxF, drag.fingers.get() as number);
      setVel(`vx ${Math.round(v as number)} fingers ${drag.fingers.get()} max ${maxF} x ${Math.round(drag.x.get() as number)}`);
    });
    return () => a.remove();
  }, [drag]);
  useEffect(() => {
    const sub = gesture.pressed.addListener(v => setHeld(String(v)));
    const show = () => setGs(`s ${(gesture.scale.get() as number).toFixed(2)} r ${Math.round(gesture.rotation.get() as number)} f ${gesture.fingers.get()}`);
    const a = gesture.scale.addListener(show);
    const b = gesture.rotation.addListener(show);
    const c = gesture.fingers.addListener(show);
    return () => [sub, a, b, c].forEach(x => x.remove());
  }, [gesture]);
  useEffect(() => {
    const sub = scroll.y.isAbove(50).addListener(v => setPast(v as boolean));
    const id = setTimeout(() => ref.current?.scrollToOffset({offset: 300, animated: true}), 250000);
    return () => {
      sub.remove();
      clearTimeout(id);
    };
  }, [scroll]);
  const compact = scroll.y.isAbove(50);
  const spin = React.useRef(new Animated.Value(0)).current;
  const fade = React.useRef(new Animated.Value(1)).current;
  useEffect(() => {
    Animated.loop(Animated.timing(spin, {toValue: 1, duration: 2000, useNativeDriver: true})).start();
    const id = setTimeout(() => Animated.timing(fade, {toValue: 0.2, duration: 500, useNativeDriver: false}).start(), 1000);
    return () => clearTimeout(id);
  }, [spin, fade]);
  return (
    <View style={{flex: 1, backgroundColor: themeColors().bg}}>
      <View testID="hdr" style={{height: scroll.y.interpolate([0, 150], [200, 60], {easing: 'easeOut'}) as any, backgroundColor: compact.select(themeColors().primary, themeColors().accent).timing({duration: 300}) as any, justifyContent: 'flex-end', padding: 12}}>
        <Text style={{color: themeColors().onPrimary, fontSize: 22}}>Header {past ? '(listener: past 50)' : '(listener: top)'}</Text>
        <Text style={{color: themeColors().onPrimary, opacity: compact.select(1, 0).timing({duration: 400}) as any}}>Compact title</Text>
      </View>
      <View testID="gbox" onTouchStart={gesture} style={{margin: 16, height: 120, borderRadius: 16, justifyContent: 'center', alignItems: 'center', backgroundColor: gesture.pressed.timing({duration: 600, easing: 'linear'}).interpolate([0, 1], [themeColors().card, themeColors().accent]) as any, transform: [{scale: gesture.scale.spring() as any}, {rotate: gesture.rotation.spring() as any}]}}>
        <Text style={tc()}>Hold, pinch or rotate: {held} {vel}</Text>
        <Text style={tc()}>{gs}</Text>
      </View>
      <View style={{flexDirection: 'row', gap: 16, marginHorizontal: 16}}>
        <View testID="drag" onTouchStart={drag} style={{zIndex: 10, width: 60, height: 60, borderRadius: 30, backgroundColor: themeColors().primary, transform: [{translateX: drag.x}, {translateY: drag.y}]}} />
        <View testID="hover" onPointerMove={pointer} style={{width: 60, height: 60, backgroundColor: themeColors().accent, opacity: pointer.inside.select(1, 0.3)}} />
        <View testID="spin" style={{width: 60, height: 60, backgroundColor: '#10b981', transform: [{rotate: spin.interpolate({inputRange: [0, 1], outputRange: ['0deg', '360deg']})}]}} />
        <View testID="fade" style={{width: 60, height: 60, backgroundColor: '#ef4444', opacity: fade}} />
      </View>
      <FlatList ref={ref} onScroll={scroll} data={Array.from({length: 40}, (_, i) => i)} keyExtractor={i => String(i)} renderItem={({item}) => <Text style={[tc(), {padding: 16}]}>Row {item}</Text>} />
    </View>
  );
}
