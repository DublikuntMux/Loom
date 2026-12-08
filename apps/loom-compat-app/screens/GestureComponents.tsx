/**
 * react-native-gesture-handler (v3) components render: ScrollView, FlatList, RectButton, Pressable, Switch and
 * TextInput from the library, each holding a measured child. A component that renders nothing measures 0 (or never
 * calls back).
 */
import React, {useEffect, useRef} from 'react';
import {Text, View} from 'react-native';
import {
  FlatList,
  GestureHandlerRootView,
  Pressable,
  RectButton,
  ScrollView,
  Switch,
  TextInput,
} from 'react-native-gesture-handler';
import {near, report, wait} from '../report';

type Ref = {current: any};
const size = (ref: Ref) =>
  new Promise<[number, number]>(resolve => {
    const timer = setTimeout(() => resolve([-1, -1]), 2000);
    if (!ref.current) {
      clearTimeout(timer);
      resolve([-1, -1]);
      return;
    }
    ref.current.measure((_x: number, _y: number, w: number, h: number) => {
      clearTimeout(timer);
      resolve([w, h]);
    });
  });

export default function GestureComponents() {
  const inScroll = useRef<View>(null);
  const row0 = useRef<View>(null);
  const inButton = useRef<View>(null);
  const inPressable = useRef<View>(null);
  const input = useRef<any>(null);
  const sw = useRef<any>(null);
  useEffect(() => {
    (async () => {
      await wait(1200);
      const scroll = await size(inScroll);
      const list = await size(row0);
      const button = await size(inButton);
      const pressable = await size(inPressable);
      const textInput = await size(input);
      const switchSize = await size(sw);
      report('react-native-gesture-handler components', {
        scroll: `${scroll[0]}x${scroll[1]}`,
        list: `${list[0]}x${list[1]}`,
        button: `${button[0]}x${button[1]}`,
        pressable: `${pressable[0]}x${pressable[1]}`,
        textInput: `${textInput[0]}x${textInput[1]}`,
        switch: `${switchSize[0]}x${switchSize[1]}`,
        scrollRenders: near(scroll[0], 100) && near(scroll[1], 30),
        listRenders: near(list[1], 30) && list[0] > 0,
        buttonRenders: near(button[0], 100) && near(button[1], 30),
        pressableRenders: near(pressable[0], 100) && near(pressable[1], 30),
        textInputRenders: textInput[1] > 0,
        switchRenders: switchSize[0] > 0 && switchSize[1] > 0,
      });
    })();
  }, []);
  return (
    <GestureHandlerRootView style={{flex: 1, padding: 16}}>
      <ScrollView style={{height: 60}}>
        <View ref={inScroll} style={{width: 100, height: 30, backgroundColor: '#0a84ff'}} />
      </ScrollView>
      <FlatList
        style={{height: 100}}
        data={[0, 1, 2]}
        keyExtractor={item => String(item)}
        renderItem={({item}) => (
          <View ref={item === 0 ? row0 : undefined} style={{height: 30, backgroundColor: '#30d158'}}>
            <Text>{`row ${item}`}</Text>
          </View>
        )}
      />
      <RectButton style={{marginTop: 8}}>
        <View ref={inButton} style={{width: 100, height: 30, backgroundColor: '#ff9f0a'}} />
      </RectButton>
      <Pressable style={{marginTop: 8}}>
        <View ref={inPressable} style={{width: 100, height: 30, backgroundColor: '#bf5af2'}} />
      </Pressable>
      <TextInput ref={input} style={{marginTop: 8, height: 40, borderWidth: 1}} defaultValue="text" />
      <Switch ref={sw} style={{marginTop: 8}} value />
    </GestureHandlerRootView>
  );
}
