import './nativewind.css';
import React, {useEffect, useRef, useState} from 'react';
import {Text, View} from 'react-native';
import {checkKit} from './measure';

function Screen() {
  const a = useRef<View>(null);
  const b = useRef<View>(null);
  const c = useRef<View>(null);
  const [big, setBig] = useState(false);
  useEffect(() => {
    checkKit('nativewind', {a, b, c}, () => setBig(true));
  }, []);
  return (
    <View className="p-4 bg-white">
      <View ref={a} className="w-20 h-10 bg-sky-600" />
      <View ref={b} className={big ? 'w-32 h-10 bg-emerald-500 mt-3' : 'w-20 h-10 bg-emerald-500 mt-3'} />
      <View className="flex-row w-[300px] mt-3 gap-3">
        <View className="w-20 h-10 bg-amber-500" />
        <View ref={c} className="flex-1 h-10 bg-rose-500" />
      </View>
      <Text className="text-lg font-bold text-slate-900 mt-3">NativeWind</Text>
    </View>
  );
}

export default {name: 'nativewind', Screen};
