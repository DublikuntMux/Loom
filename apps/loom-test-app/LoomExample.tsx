/**
 * The example library screen (examples/loom-example-library): one native codebase that supports Fabric
 * and Loom. It measures a view, sets its opacity from native code and counts the frames the renderer
 * reported, then logs `[example] ...` lines so a run can be checked from the log.
 *
 * @format
 */
import {useEffect, useRef, useState} from 'react';
import {findNodeHandle, NativeModules, Text, View} from 'react-native';
import {createSource, toSpec} from 'react-native-loom';
import {
  frames,
  measure,
  publishSine,
  readExpression,
  renderer,
  setOpacity,
  stopPublishing,
} from 'react-native-loom-example-library';

// A source C++ publishes (a thread of the example library, no JavaScript) and the bar below follows.
const sine = createSource('loomexample.sine', ['value']);

export default function LoomExample() {
  const box = useRef<View>(null);
  const bar = useRef<View>(null);
  const [report, setReport] = useState('running');
  const [nativeReport, setNativeReport] = useState('running');

  // Native values: C++ publishes `sine`, the bar's width (a layout length) and opacity (paint) follow it with no
  // JavaScript, and C++ reads the same expression back through loom::Expression.
  useEffect(() => {
    const started = publishSine('loomexample.sine', 1000);
    const widths: number[] = [];
    const sample = () => {
      const tag = findNodeHandle(bar.current);
      const frame = tag == null ? null : measure(tag);
      if (frame != null) {
        widths.push(Math.round(frame.width));
      }
    };
    const timers = [200, 280, 360, 440, 520, 600].map(ms => setTimeout(sample, ms));
    const done = setTimeout(() => {
      const value = sine.read('value');
      const doubled = readExpression(toSpec(sine.value.mul(2)));
      const text = JSON.stringify({
        published: started,
        value: Math.round(value * 1000) / 1000,
        expression: doubled == null ? null : Math.round(doubled * 1000) / 1000,
        widths,
      });
      console.log('[example-sources] ' + text);
      NativeModules.LoomBuildConfig?.log?.('[example-sources] ' + text);
      setNativeReport(text);
    }, 700);
    return () => {
      timers.forEach(clearTimeout);
      clearTimeout(done);
      stopPublishing();
    };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      const tag = findNodeHandle(box.current);
      if (tag == null) {
        setReport('no node');
        return;
      }
      const frame = measure(tag);
      const ok = setOpacity(tag, 0.5);
      setTimeout(() => {
        const text = JSON.stringify({
          renderer: renderer(),
          frame,
          setOpacity: ok,
          frames: frames(),
        });
        console.log('[example] ' + text);
        // iOS Release builds print no console.log; BenchProbe.mm forwards this to the device console (absent on Android).
        NativeModules.LoomBuildConfig?.log?.('[example] ' + text);
        setReport(text);
      }, 300);
    }, 500);
    return () => clearTimeout(timer);
  }, []);

  return (
    <View style={{flex: 1, padding: 24, backgroundColor: '#fff'}}>
      <Text testID="example-title" style={{fontSize: 18, marginBottom: 12}}>
        Loom example library
      </Text>
      <View
        ref={box}
        collapsable={false}
        testID="example-box"
        style={{
          width: 160,
          height: 80,
          marginLeft: 20,
          marginTop: 10,
          backgroundColor: '#2563eb',
        }}
      />
      <View
        ref={bar}
        collapsable={false}
        testID="example-bar"
        style={{
          width: sine.value.mul(200).add(20) as unknown as number,
          height: 12,
          marginLeft: 20,
          marginTop: 12,
          backgroundColor: '#16a34a',
          opacity: sine.value.mul(0.6).add(0.4) as unknown as number,
        }}
      />
      <Text testID="example-report" style={{marginTop: 16, fontSize: 12}}>
        {report}
      </Text>
      <Text testID="example-sources" style={{marginTop: 8, fontSize: 12}}>
        {nativeReport}
      </Text>
    </View>
  );
}
