import './uniwind.css';
import React, {useEffect, useRef, useState} from 'react';
import {Text, View} from 'react-native';
import {Uniwind} from 'uniwind';
import {checkKit} from './measure';
import {near, wait} from '../report';

function Screen() {
  const a = useRef<View>(null);
  const b = useRef<View>(null);
  const c = useRef<View>(null);
  const d = useRef<View>(null);
  const [big, setBig] = useState(false);
  const renders = useRef(0);
  renders.current++;
  const width = () => new Promise<number>(r => (d.current ? d.current.measure((_x, _y, w) => r(w)) : r(-1)));
  useEffect(() => {
    // A theme switch re-resolves the class of a mounted node (dark:w-32) with no render of this component.
    const theme = async () => {
      Uniwind.setTheme('light');
      await wait(500);
      const rendersBefore = renders.current;
      const light = await width();
      Uniwind.setTheme('dark');
      await wait(800);
      const dark = await width();
      const rendersAfter = renders.current;
      Uniwind.setTheme('light');
      await wait(800);
      const back = await width();
      return {
        themeLight: light,
        themeDark: dark,
        themeBack: back,
        themed: near(light, 80) && near(dark, 128) && near(back, 80),
        _themeRenders: rendersAfter - rendersBefore,
      };
    };
    checkKit('uniwind', {a, b, c}, () => setBig(true), theme);
  }, []);
  return (
    <View className="p-4 bg-white">
      <View ref={a} className="w-20 h-10 bg-sky-600" />
      <View ref={b} className={big ? 'w-32 h-10 bg-emerald-500 mt-3' : 'w-20 h-10 bg-emerald-500 mt-3'} />
      <View className="flex-row w-[300px] mt-3 gap-3">
        <View className="w-20 h-10 bg-amber-500" />
        <View ref={c} className="flex-1 h-10 bg-rose-500" />
      </View>
      <View ref={d} className="w-20 dark:w-32 h-10 bg-violet-500 mt-3" />
      <Text className="text-lg font-bold text-slate-900 mt-3">Uniwind</Text>
    </View>
  );
}

export default {name: 'uniwind', Screen};
