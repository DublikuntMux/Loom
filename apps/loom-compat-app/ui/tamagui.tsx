import React, {useEffect, useRef, useState} from 'react';
import {View as RNView, Text as RNText} from 'react-native';
import {TamaguiProvider, Text, View, XStack, YStack} from 'tamagui';
import {config} from './tamagui.config';
import {checkKit} from './measure';

function Screen() {
  const a = useRef<any>(null);
  const b = useRef<any>(null);
  const c = useRef<any>(null);
  const [big, setBig] = useState(false);
  useEffect(() => {
    checkKit('tamagui', {a, b, c}, () => setBig(true));
  }, []);
  return (
    <TamaguiProvider config={config} defaultTheme="light">
      <YStack padding={16} backgroundColor="white">
        <View ref={a} width={80} height={40} backgroundColor="$blue9" />
        <View ref={b} width={big ? 128 : 80} height={40} backgroundColor="$green9" marginTop={12} />
        <XStack width={300} marginTop={12} gap={12}>
          <View width={80} height={40} backgroundColor="$yellow9" />
          <View ref={c} flex={1} height={40} backgroundColor="$red9" />
        </XStack>
        <Text fontSize={18} fontWeight="700" marginTop={12}>
          Tamagui
        </Text>
        {/* Tamagui leaves React Native's own View and Text alone, so this tree folds next to its components. */}
        <RNView style={{padding: 4, marginTop: 8}}>
          <RNText>react-native tree</RNText>
          <RNView style={{height: 10, backgroundColor: '#999'}} />
        </RNView>
      </YStack>
    </TamaguiProvider>
  );
}

export default {name: 'tamagui', Screen};
