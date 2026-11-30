import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {useApp} from './store';

// The splash screen JS keeps up until the first screen's data arrives, hidden from an effect
// (useScreenReady), the way apps that use a splash library do.
export function Splash() {
  const hidden = useApp(s => s.splashHidden);
  if (hidden) {
    return null;
  }
  return (
    <View style={styles.splash} pointerEvents="auto">
      <Text style={styles.logo}>Loom Bench</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  splash: {...StyleSheet.absoluteFill, backgroundColor: '#1d9bf0', alignItems: 'center', justifyContent: 'center', zIndex: 100},
  logo: {color: '#fff', fontSize: 32, fontWeight: '800'},
});
