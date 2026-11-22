import React, {useState} from 'react';
import {Image, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {Screen, Sub, Title, useScreenReady} from '../components/common';
import {useTheme} from '../theme';

// A 1x1 transparent PNG: deterministic and offline, so the inline `Image` shape is the same on both arms.
const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

/**
 * Correctness shapes for inline views inside `Text`, shared by the `stock` and Loom builds so the screenshot and
 * frame comparison runs the same JavaScript. Static on purpose: nothing here animates, so two screenshots taken
 * at any time show the same thing.
 */
export function InlineViews() {
  const {colors} = useTheme();
  const [taps, setTaps] = useState(0);
  // Static screen: ready as soon as it mounts, so the splash hides.
  useScreenReady('inline', true);
  const dot = {width: 16, height: 16, borderRadius: 8, backgroundColor: colors.accent};
  const block = {width: 40, height: 20, backgroundColor: colors.primary, borderRadius: 4};

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <Title>Inline views in Text</Title>
        <Sub>Same JavaScript on stock and Loom; frames within 1 px.</Sub>

        <View style={styles.row} testID="shape-icon">
          <Sub>Icon in text</Sub>
          <Text style={[styles.paragraph, {color: colors.text}]}>
            Status <View testID="inline-icon" style={dot} /> online now
          </Text>
        </View>

        <View style={styles.row} testID="shape-auto">
          <Sub>Auto-width view with text</Sub>
          <Text style={[styles.paragraph, {color: colors.text}]}>
            Tag <View testID="inline-auto" style={[styles.badge, {backgroundColor: colors.card}]}>
              <Text style={{color: colors.text}}>xyz</Text>
            </View> after
          </Text>
        </View>

        <View style={styles.row} testID="shape-nested">
          <Sub>Text &gt; View &gt; Text</Sub>
          <Text style={[styles.paragraph, {color: colors.text}]}>
            Price <View testID="inline-nested" style={[styles.block, {backgroundColor: colors.card}]}>
              <Text testID="inline-nested-text" style={{color: colors.text}}>inner</Text>
            </View> total
          </Text>
        </View>

        <View style={styles.row} testID="shape-image">
          <Sub>Inline image</Sub>
          <Text style={[styles.paragraph, {color: colors.text}]}>
            Image <Image testID="inline-image" source={{uri: PIXEL}} style={styles.image} /> done
          </Text>
        </View>

        <View style={styles.row} testID="shape-wrap">
          <Sub>Wrapping across lines</Sub>
          <Text style={[styles.paragraph, {color: colors.text}]}>
            A long line of text that has to wrap around the inline views so they land on different lines
            <View testID="inline-wrap-1" style={dot} />
            and keep going with more words for a second and a third line here
            <View testID="inline-wrap-2" style={block} />
            and the end.
          </Text>
        </View>

        <View style={styles.row} testID="shape-clip">
          <Sub>numberOfLines clip</Sub>
          <Text numberOfLines={2} style={[styles.paragraph, {color: colors.text}]}>
            First line of text, second line of text and then an inline view that would be clipped
            <View testID="inline-clipped" style={dot} /> along with more words after it that never show.
          </Text>
        </View>

        <View style={styles.row} testID="shape-rtl">
          <Sub>RTL</Sub>
          <Text style={[styles.paragraph, styles.rtl, {color: colors.text}]}>
            قبل <View testID="inline-rtl" style={dot} /> بعد
          </Text>
        </View>

        <View style={styles.row} testID="shape-tap">
          <Sub>Tap target</Sub>
          <Text style={[styles.paragraph, {color: colors.text}]}>
            Tap <Pressable testID="inline-press" onPress={() => setTaps(n => n + 1)} style={[styles.tapTarget, {backgroundColor: colors.primary}]} /> here. Taps: {taps}
          </Text>
        </View>

        <View style={styles.row} testID="shape-hidden">
          <Sub>Hidden and removed</Sub>
          <Text style={[styles.paragraph, {color: colors.text}]}>
            Before <View style={{display: 'none'}} /> after, no gap.
          </Text>
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {padding: 16, gap: 12, paddingBottom: 48},
  row: {gap: 4},
  paragraph: {fontSize: 16, lineHeight: 24},
  rtl: {writingDirection: 'rtl', textAlign: 'right'},
  badge: {paddingHorizontal: 4, borderRadius: 4},
  block: {width: 44, height: 18, borderRadius: 3, alignItems: 'center', justifyContent: 'center'},
  image: {width: 20, height: 20, backgroundColor: '#888'},
  tapTarget: {width: 24, height: 16, borderRadius: 8},
});
