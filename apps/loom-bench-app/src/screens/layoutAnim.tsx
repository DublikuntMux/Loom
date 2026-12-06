import React, {useState} from 'react';
import {LayoutAnimation, Pressable, Text, View} from 'react-native';
import {useScreenReady} from '../components/common';
import {useTheme} from '../theme';

function Btn({label, onPress}: {label: string; onPress: () => void}) {
  return (
    <Pressable onPress={onPress} style={{padding: 8, borderRadius: 8, backgroundColor: '#ddd'}}>
      <Text>{label}</Text>
    </Pressable>
  );
}

export function LayoutAnimScreen() {
  useScreenReady('layout-anim', true);
  const {colors} = useTheme();
  const [items, setItems] = useState([1, 2, 3]);
  const [tall, setTall] = useState(false);
  const [ends, setEnds] = useState(0);
  const config = {
    duration: 1600,
    create: {type: 'linear', property: 'opacity'},
    update: {type: 'easeInEaseOut'},
    delete: {type: 'linear', property: 'opacity'},
  } as const;
  const run = (change: () => void, custom: any = config) => {
    LayoutAnimation.configureNext(custom, () => setEnds(n => n + 1));
    change();
  };
  return (
    <View style={{flex: 1, backgroundColor: colors.bg, padding: 16, gap: 10}}>
      <View style={{flexDirection: 'row', gap: 8, flexWrap: 'wrap'}}>
        <Btn label="add" onPress={() => run(() => setItems(list => [...list, (list[list.length - 1] ?? 0) + 1]))} />
        <Btn label="remove" onPress={() => run(() => setItems(list => list.slice(1)))} />
        <Btn label="grow" onPress={() => run(() => setTall(v => !v))} />
        <Btn label="spring" onPress={() => run(() => setTall(v => !v), LayoutAnimation.Presets.spring)} />
        <Btn label="plain" onPress={() => setItems(list => [...list, (list[list.length - 1] ?? 0) + 1])} />
      </View>
      <Text testID="la-ends">ends:{ends}</Text>
      <View>
        {items.map((i, index) => (
          <View key={i} style={{height: index === 0 && tall ? 90 : 40, marginBottom: 6, borderRadius: 8, backgroundColor: '#61dafb', justifyContent: 'center', paddingLeft: 10}}>
            <Text>item {i}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}
