/**
 * Every platform source on one screen, for a device check: scroll (with a sticky header), keyboard, gesture and
 * pointer. Each shows a native-bound view next to the number JavaScript sees, and logs `[sources] {...}`.
 *
 * @format
 */
import {useEffect, useRef, useState} from 'react';
import {findNodeHandle, NativeModules, Pressable, ScrollView, Text, TextInput, View} from 'react-native';
import {keyboard, useGestureSource, usePointerSource, useScrollSource} from 'react-native-loom';
import {measure} from 'react-native-loom-example-library';

export default function LoomSourcesCheck() {
  const scroll = useScrollSource();
  const gesture = useGestureSource({release: 'stay'});
  const pointer = usePointerSource();
  const [y, setY] = useState(0);
  const [report, setReport] = useState('');
  const [lifting, setLifting] = useState(true);
  const bar = useRef<View>(null);
  const lift = useRef<View>(null);
  const header = useRef<View>(null);
  const hoverBar = useRef<View>(null);
  const pinchBox = useRef<View>(null);
  const state = useRef({y: 0});

  useEffect(() => {
    const timer = setInterval(() => {
      const width = (ref: View | null) => {
        const tag = findNodeHandle(ref);
        const frame = tag == null ? null : measure(tag);
        return frame == null ? null : frame;
      };
      const text = JSON.stringify({
        scrollY: Math.round(state.current.y),
        barWidth: Math.round(width(bar.current)?.width ?? -1),
        headerY: Math.round(width(header.current)?.y ?? -1),
        liftY: Math.round(width(lift.current)?.y ?? -1),
        hoverBar: Math.round(width(hoverBar.current)?.width ?? -1),
        pinch: Math.round(width(pinchBox.current)?.width ?? -1),
      });
      setReport(text);
      console.log('[sources] ' + text);
      NativeModules.LoomBuildConfig?.log?.('[sources] ' + text);
    }, 700);
    return () => clearInterval(timer);
  }, []);

  return (
    <View style={{flex: 1, backgroundColor: '#fff', paddingTop: 60}}>
      <Text testID="sources-report" style={{fontSize: 11, marginLeft: 12}}>
        {report}
      </Text>
      <View
        ref={bar}
        collapsable={false}
        style={{height: 10, marginLeft: 12, marginTop: 6, backgroundColor: '#16a34a', width: scroll.y.mul(0.5).add(10) as unknown as number}}
      />
      <View style={{height: 200, marginTop: 8}}>
        <ScrollView
          onScroll={scroll.with((e: {nativeEvent: {contentOffset: {y: number}}}) => {
            state.current.y = e.nativeEvent.contentOffset.y;
            setY(e.nativeEvent.contentOffset.y);
          })}
          scrollEventThrottle={16}>
          <View style={{height: 120, backgroundColor: '#e5e7eb'}} />
          <View
            ref={header}
            collapsable={false}
            style={{position: 'sticky', top: 0, height: 36, backgroundColor: '#fde68a', ':stuck': {backgroundColor: '#f97316'}} as never}>
            <Text>Sticky header {Math.round(y)}</Text>
          </View>
          <View style={{height: 700, backgroundColor: '#f1f5f9'}} />
        </ScrollView>
      </View>
      <TextInput testID="sources-input" placeholder="type here" style={{marginTop: 8, marginHorizontal: 12, height: 36, borderWidth: 1, borderColor: '#94a3b8'}} />
      <Pressable testID="sources-toggle" onPress={() => setLifting(on => !on)}>
        <Text style={{marginLeft: 12, marginTop: 4}}>{lifting ? 'lift on (tap to remove)' : 'lift off (tap to add)'}</Text>
      </Pressable>
      {lifting ? (
        <View
          ref={lift}
          collapsable={false}
          style={{width: 80, height: 24, marginLeft: 12, marginTop: 8, backgroundColor: '#2563eb', transform: [{translateY: keyboard.height.mul(-1)}]}}
        />
      ) : null}
      <View
        ref={hoverBar}
        collapsable={false}
        style={{height: 6, marginLeft: 12, marginTop: 8, backgroundColor: '#7c3aed', width: pointer.x.add(10) as unknown as number}}
      />
      <View style={{flexDirection: 'row', marginTop: 12}}>
        <View
          ref={pinchBox}
          testID="sources-gesture"
          onTouchStart={gesture}
          collapsable={false}
          style={{width: 100, height: 100, marginLeft: 12, backgroundColor: '#dc2626', transform: [{scale: gesture.scale}, {rotate: gesture.rotation}]}}
        />
        <View
          testID="sources-pointer"
          onPointerMove={pointer}
          collapsable={false}
          style={{width: 100, height: 100, marginLeft: 24, backgroundColor: '#7c3aed', opacity: pointer.inside.mul(0.6).add(0.4) as unknown as number}}
        />
      </View>
    </View>
  );
}
