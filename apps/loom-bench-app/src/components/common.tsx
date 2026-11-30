import React, {memo, useEffect, useRef} from 'react';
import {Image, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle} from 'react-native';
import {NativeNitroImage, useImage} from 'react-native-nitro-image';
import Animated, {useAnimatedStyle, useSharedValue, withTiming} from 'react-native-reanimated';
import {img} from '../config';
import {useApp} from '../store';
import {useTheme} from '../theme';
import {launchConfig, log, mark} from '../bench/probe';
import {captureSnapshot} from '../bench/snapshot';
import {emit} from '../bench/events';

/**
 * The view the native probe watches: `bench-ready:<id>` appears in the tree when the screen's first
 * meaningful content is laid out and the splash is gone, and native marks when it is drawn and when
 * the frame holding it is committed. 1x1 and non-collapsable so it is a real native view.
 */
export function ReadyMark({id}: {id: string}) {
  const ready = useApp(s => s.ready[id]);
  const splashHidden = useApp(s => s.splashHidden);
  const shown = !!ready && splashHidden;
  // First-screen snapshots: the four TTI screens hand their records to native once, when the splash
  // is gone and the content is laid out (this view is in the tree), not before: a capture taken in the
  // effect that hides the splash would hold the splash. A no-op unless the snapshot setting is on.
  useEffect(() => {
    if (shown) {
      captureSnapshot(id);
    }
  }, [shown, id]);
  if (!shown) {
    return null;
  }
  return <View nativeID={`bench-ready:${id}`} collapsable={false} pointerEvents="none" style={styles.ready} />;
}

/** Marks the screen ready once `cond` holds, from an effect (the hide-splash-from-JS pattern). */
export function useScreenReady(id: string, cond: boolean) {
  const markReady = useApp(s => s.markReady);
  const hideSplash = useApp(s => s.hideSplash);
  const unready = useApp(s => s.unready);
  useEffect(() => {
    if (cond) {
      mark('js_ready', id);
      markReady(id);
      hideSplash();
      emit(`ready:${id}`);
    }
  }, [cond, id, markReady, hideSplash]);
  // Leaving the screen clears the flag so a later visit is measured from scratch.
  useEffect(() => () => unready(id), [id, unready]);
}

/**
 * Returns a callback rows call from `onLayout` (for the first `needed` rows); the screen is ready
 * once `needed` calls happened and `enabled` holds. "Laid out" is JS's view of readiness: the
 * native draw/commit mark on the ReadyMark view is what is reported.
 */
export function useReadyAfter(id: string, needed: number, enabled = true): () => void {
  const count = useRef(0);
  const [ok, setOk] = React.useState(false);
  const hideSplash = useApp(s => s.hideSplash);
  const hit = React.useCallback(() => {
    count.current++;
    if (count.current <= needed) {
      mark('ready_progress', `${id}:${count.current}/${needed}`);
      if (count.current === 1) {
        // The first row is laid out natively and its handlers are attached: the screen takes input, and
        // the splash goes (images and the rest of the viewport fill in behind it, as in a real app).
        mark('screen_interactive', id);
        hideSplash();
      }
    }
    if (count.current === needed) {
      setOk(true);
    }
  }, [needed, id, hideSplash]);
  useScreenReady(id, ok && enabled);
  return hit;
}

export const RemoteImage = memo(function RemoteImage({
  url,
  size,
  ratio = 1,
  style,
  onLoaded,
  onLayout,
}: {
  url: string;
  size: number;
  ratio?: number;
  style?: StyleProp<ViewStyle>;
  onLoaded?: () => void;
  onLayout?: () => void;
}) {
  const {colors} = useTheme();
  const source = {url: img(url, size, ratio)};
  const {image, error} = useImage(source);
  useEffect(() => {
    if (error) {
      log(`[bench] image error ${url}: ${error.message}`);
    }
  }, [error, url]);
  const reported = useRef(false);
  useEffect(() => {
    if (image && !reported.current) {
      reported.current = true;
      onLoaded?.();
    }
  }, [image, onLoaded]);
  return (
    <View style={[{backgroundColor: colors.border}, style]} onLayout={onLayout}>
      {launchConfig.plainImages ? (
        <Image source={{uri: source.url}} style={StyleSheet.absoluteFill} onLoad={onLoaded} />
      ) : image ? (
        <NativeNitroImage image={image} style={StyleSheet.absoluteFill} />
      ) : null}
    </View>
  );
});

export const Avatar = memo(function Avatar({url, size = 40, onLoaded}: {url: string; size?: number; onLoaded?: () => void}) {
  return <RemoteImage url={url.replace(/\d+\.png$/, '')} size={size * 3 > 128 ? 256 : 128} style={{width: size, height: size, borderRadius: size / 2, overflow: 'hidden'}} onLoaded={onLoaded} />;
});

export function Title({children, style}: {children: React.ReactNode; style?: object}) {
  const {colors} = useTheme();
  return <Text style={[styles.title, {color: colors.text}, style]}>{children}</Text>;
}

export function Body({children, lines, style}: {children: React.ReactNode; lines?: number; style?: object}) {
  const {colors} = useTheme();
  return (
    <Text numberOfLines={lines} style={[styles.body, {color: colors.text}, style]}>
      {children}
    </Text>
  );
}

export function Sub({children, style, lines}: {children: React.ReactNode; style?: object; lines?: number}) {
  const {colors} = useTheme();
  return (
    <Text numberOfLines={lines} style={[styles.sub, {color: colors.sub}, style]}>
      {children}
    </Text>
  );
}

export function Button({label, onPress, testID, style}: {label: string; onPress: () => void; testID?: string; style?: StyleProp<ViewStyle>}) {
  const {colors} = useTheme();
  return (
    <Pressable testID={testID} onPress={onPress} style={[styles.button, {backgroundColor: colors.primary}, style]}>
      <Text style={styles.buttonText}>{label}</Text>
    </Pressable>
  );
}

/** A pulsing dot driven by a Reanimated shared value: the animated-header / badge pattern. */
export function PulseDot({color = '#1d9bf0'}: {color?: string}) {
  const v = useSharedValue(0);
  useEffect(() => {
    v.value = withTiming(1, {duration: 600});
  }, [v]);
  const style = useAnimatedStyle(() => ({opacity: v.value, transform: [{scale: 0.6 + 0.4 * v.value}]}));
  return <Animated.View style={[styles.dot, {backgroundColor: color}, style]} />;
}

export function Separator() {
  const {colors} = useTheme();
  return <View style={{height: StyleSheet.hairlineWidth, backgroundColor: colors.border}} />;
}

export function Screen({children, style}: {children: React.ReactNode; style?: StyleProp<ViewStyle>}) {
  const {colors} = useTheme();
  return <View style={[{flex: 1, backgroundColor: colors.bg}, style]}>{children}</View>;
}

export function ErrorScreen({message, onRetry}: {message: string; onRetry?: () => void}) {
  const {colors} = useTheme();
  return (
    <View style={[styles.center, {backgroundColor: colors.bg}]} testID="server-error">
      <Title>Server unreachable</Title>
      <Sub style={{margin: 12, textAlign: 'center'}}>{message}</Sub>
      {onRetry ? <Button label="Retry" onPress={onRetry} /> : null}
    </View>
  );
}

export function formatCount(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

export function timeAgo(ts: number): string {
  const mins = Math.max(1, Math.round((1_760_000_000_000 - ts) / 60_000));
  return mins < 60 ? `${mins}m` : mins < 1440 ? `${Math.round(mins / 60)}h` : `${Math.round(mins / 1440)}d`;
}

const styles = StyleSheet.create({
  ready: {position: 'absolute', top: 0, left: 0, width: 1, height: 1, opacity: 0.01, backgroundColor: '#000'},
  title: {fontSize: 17, fontWeight: '600'},
  body: {fontSize: 15, lineHeight: 21},
  sub: {fontSize: 13},
  button: {paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8, alignItems: 'center'},
  buttonText: {color: '#fff', fontWeight: '600'},
  dot: {width: 10, height: 10, borderRadius: 5},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24},
});
