import React, {useEffect, useMemo, useRef, useState} from 'react';
import {FlatList, Pressable, StyleSheet, Text, View} from 'react-native';
import {FlashList} from '@shopify/flash-list';
import {useNavigation} from '@react-navigation/native';
import {useQuery} from '@tanstack/react-query';
import Video from 'react-native-video';
import LottieView from 'lottie-react-native';
import PagerView from 'react-native-pager-view';
import MapView, {Marker} from 'react-native-maps';
import BottomSheet, {BottomSheetFlatList} from '@gorhom/bottom-sheet';
import Animated, {FadeInDown, useAnimatedStyle, useSharedValue, withTiming} from 'react-native-reanimated';
import {api, type Page} from '../api';
import {abs} from '../config';
import {Body, Button, ErrorScreen, ReadyMark, RemoteImage, Screen, Separator, Sub, Title, useReadyAfter, useScreenReady} from '../components/common';
import {emit} from '../bench/events';
import {registerController} from '../bench/bridge';
import {useTheme} from '../theme';

type MediaItem = {id: number; url: string; ratio: number};

export function Media() {
  const q = useQuery({queryKey: ['media'], queryFn: () => api<Page<MediaItem>>('/users/3/media?limit=120')});
  const hit = useReadyAfter('media', 6, !!q.data);
  const [playing, setPlaying] = useState(true);
  if (q.isError) {
    return <ErrorScreen message={String(q.error)} />;
  }
  return (
    <Screen>
      <FlashList
        testID="media-grid"
        data={q.data?.items ?? []}
        masonry
        numColumns={3}
        keyExtractor={m => String(m.id)}
        ListHeaderComponent={
          <Pressable onPress={() => setPlaying(p => !p)}>
            <Video source={{uri: abs('/video/sample.mp4')}} style={styles.video} paused={!playing} repeat muted resizeMode="cover" onLoad={() => emit('video-loaded')} />
          </Pressable>
        }
        renderItem={({item, index}) => (
          <RemoteImage url={item.url} size={256} ratio={item.ratio} onLoaded={index < 6 ? hit : undefined} style={{aspectRatio: item.ratio, margin: 1}} />
        )}
      />
      <ReadyMark id="media" />
    </Screen>
  );
}

const PAGES = [
  {title: 'Welcome', text: 'Everything you need, in one place.'},
  {title: 'Stay in sync', text: 'Your data follows you across every device.'},
  {title: 'Move fast', text: 'Gestures and animations at 120 frames per second.'},
  {title: 'Ready?', text: 'Tap to get started.'},
];

export function Onboarding() {
  const {colors} = useTheme();
  const nav = useNavigation<any>();
  const [page, setPage] = useState(0);
  const ref = useRef<PagerView>(null);
  const progress = useSharedValue(0);
  const [laidOut, setLaidOut] = useState(false);
  useScreenReady('onboarding', laidOut);
  useEffect(() => {
    progress.value = withTiming(page, {duration: 250});
  }, [page, progress]);
  const bar = useAnimatedStyle(() => ({width: `${((progress.value + 1) / PAGES.length) * 100}%`}));
  return (
    <Screen>
      <PagerView ref={ref} testID="onboarding-pager" style={{flex: 1}} initialPage={0} onPageSelected={e => setPage(e.nativeEvent.position)} onLayout={() => setLaidOut(true)}>
        {PAGES.map((p, i) => (
          <View key={p.title} style={styles.page} collapsable={false}>
            <Animated.View sharedTransitionTag={i === 0 ? 'hero' : undefined}>
              <LottieView source={require('../assets/pulse.json')} autoPlay loop style={{width: 240, height: 240}} />
            </Animated.View>
            <Animated.View entering={FadeInDown.delay(100)}>
              <Title style={{fontSize: 28, textAlign: 'center'}}>{p.title}</Title>
              <Body style={{textAlign: 'center', marginTop: 8}}>{p.text}</Body>
            </Animated.View>
          </View>
        ))}
      </PagerView>
      <View style={[styles.progress, {backgroundColor: colors.border}]}>
        <Animated.View style={[styles.progressBar, {backgroundColor: colors.primary}, bar]} />
      </View>
      <View style={{padding: 16}}>
        <Button
          testID="onboarding-next"
          label={page === PAGES.length - 1 ? 'Get started' : 'Next'}
          onPress={() => (page === PAGES.length - 1 ? nav.navigate('onboarding-detail') : ref.current?.setPage(page + 1))}
        />
      </View>
      <ReadyMark id="onboarding" />
    </Screen>
  );
}

export function OnboardingDetail() {
  return (
    <Screen style={{alignItems: 'center', justifyContent: 'center'}}>
      <Animated.View sharedTransitionTag="hero">
        <LottieView source={require('../assets/pulse.json')} autoPlay loop style={{width: 320, height: 320}} />
      </Animated.View>
      <Title>You are all set</Title>
    </Screen>
  );
}

type Pin = {id: number; title: string; lat: number; lng: number; subtitle: string};

export function MapScreen() {
  const {colors} = useTheme();
  const q = useQuery({queryKey: ['pins'], queryFn: () => api<{items: Pin[]}>('/pins')});
  const [laidOut, setLaidOut] = useState(false);
  useScreenReady('map', laidOut && !!q.data);
  const snap = useMemo(() => ['25%', '60%'], []);
  const pins = q.data?.items ?? [];
  return (
    <Screen>
      <MapView
        testID="map"
        style={StyleSheet.absoluteFill}
        initialRegion={{latitude: 37.85, longitude: -122.35, latitudeDelta: 0.4, longitudeDelta: 0.5}}
        onLayout={() => setLaidOut(true)}>
        {pins.map(p => (
          <Marker key={p.id} coordinate={{latitude: p.lat, longitude: p.lng}} title={p.title} description={p.subtitle} />
        ))}
      </MapView>
      <BottomSheet snapPoints={snap} backgroundStyle={{backgroundColor: colors.card}}>
        <BottomSheetFlatList
          data={pins}
          keyExtractor={(p: Pin) => String(p.id)}
          ItemSeparatorComponent={Separator}
          renderItem={({item}: {item: Pin}) => (
            <View style={{padding: 12}}>
              <Title style={{fontSize: 15}}>{item.title}</Title>
              <Sub>{item.subtitle}</Sub>
            </View>
          )}
        />
      </BottomSheet>
      <ReadyMark id="map" />
    </Screen>
  );
}

export function StressMount() {
  const nav = useNavigation<any>();
  const [laidOut, setLaidOut] = useState(false);
  useScreenReady('stress-mount', laidOut);
  useEffect(() => registerController('stress', {mount: () => nav.navigate('stress-target'), unmount: () => nav.goBack()}), [nav]);
  return (
    <Screen style={{alignItems: 'center', justifyContent: 'center'}}>
      <View onLayout={() => setLaidOut(true)}>
        <Title style={{marginBottom: 12}}>Stress mount</Title>
        <Button testID="mount-3000" label="Mount 3,000 views" onPress={() => nav.navigate('stress-target')} />
      </View>
      <ReadyMark id="stress-mount" />
    </Screen>
  );
}

const COLORS = ['#1d9bf0', '#7856ff', '#f4511e', '#0b8043', '#e67c73', '#8e24aa', '#fbbc04'];

export function StressTarget() {
  const [laidOut, setLaidOut] = useState(false);
  useScreenReady('stress-target', laidOut);
  const cells = useMemo(() => Array.from({length: 1000}, (_, i) => i), []);
  return (
    <Screen>
      <View style={styles.stress} onLayout={() => setLaidOut(true)} testID="stress-grid">
        {cells.map(i => (
          <View key={i} style={[styles.stressCell, {backgroundColor: COLORS[i % COLORS.length]}]}>
            <View style={styles.stressInner}>
              <Text style={styles.stressText}>{i}</Text>
            </View>
          </View>
        ))}
      </View>
      <ReadyMark id="stress-target" />
    </Screen>
  );
}

export {FlatList};

const styles = StyleSheet.create({
  video: {width: '100%', height: 200, backgroundColor: '#000'},
  page: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16},
  progress: {height: 4, marginHorizontal: 24, borderRadius: 2, overflow: 'hidden'},
  progressBar: {height: 4},
  stress: {flexDirection: 'row', flexWrap: 'wrap'},
  stressCell: {width: 26, height: 26, margin: 1, borderRadius: 4, padding: 2},
  stressInner: {flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff3'},
  stressText: {fontSize: 7, color: '#fff'},
});
