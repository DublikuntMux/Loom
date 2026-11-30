import React, {useState} from 'react';
import {Image, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {Screen, Sub, Title, useScreenReady} from '../components/common';
import {useTheme} from '../theme';

/**
 * Correctness shapes for inline views inside `Text`, shared by the `stock` and Loom builds so the screenshot and
 * frame comparison runs the same JavaScript. The resize and hide/remove rows have buttons so both states can be
 * captured from the same screen.
 */
export function InlineViews() {
  const {colors} = useTheme();
  const [taps, setTaps] = useState(0);
  const [big, setBig] = useState(false);
  const [shade, setShade] = useState(false);
  // 0 mounted, 1 hidden (display none), 2 removed, then back.
  const [visibility, setVisibility] = useState(0);
  useScreenReady('inline', true);

  const dot = {width: 16, height: 16, borderRadius: 8, backgroundColor: colors.accent};
  const block = {width: 40, height: 20, backgroundColor: colors.primary, borderRadius: 4};
  const smallButton = {
    alignSelf: 'flex-start' as const,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: colors.card,
  };

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.content}>
        <Title>Inline views in Text</Title>
        <Sub>Same JavaScript on stock and Loom; frames within 1 px.</Sub>

        <View style={styles.row} testID="shape-unrelated">
          <Sub>Unrelated commit (no text change)</Sub>
          <View
            testID="unrelated-box"
            style={[styles.resizeTarget, {backgroundColor: shade ? colors.primary : colors.card}]}
          />
          <Pressable testID="unrelated-toggle" onPress={() => setShade(v => !v)} style={smallButton}>
            <Text style={{color: colors.text}}>Toggle unrelated</Text>
          </Pressable>
        </View>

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
            Image <Image testID="inline-image" source={require('../assets/inline-icon.png')} style={styles.image} /> done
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

        <View style={styles.row} testID="shape-clip-hidden">
          <Sub>numberOfLines: view on line 3 is clipped</Sub>
          <Text numberOfLines={2} style={[styles.paragraph, {color: colors.text}]}>
            {'line one\nline two\nline three '}
            <View testID="inline-clipped-away" style={dot} />
            {' end'}
          </Text>
        </View>

        <View style={styles.row} testID="shape-clip-ellipsis">
          <Sub>numberOfLines: view at the ellipsis</Sub>
          <Text numberOfLines={2} style={[styles.paragraph, {color: colors.text}]}>
            {'line one\nline two ends right here and then the inline view follows '}
            <View testID="inline-at-ellipsis" style={dot} />
            {' tail'}
          </Text>
        </View>

        <View style={styles.row} testID="shape-rtl">
          <Sub>RTL</Sub>
          <Text style={[styles.paragraph, styles.rtl, {color: colors.text}]}>
            قبل <View testID="inline-rtl" style={dot} /> بعد
          </Text>
        </View>

        <View style={styles.row} testID="shape-resize">
          <Sub>Resize inline child: {big ? 40 : 16} DIP</Sub>
          <Text style={[styles.paragraph, {color: colors.text}]}>
            Size <View testID="inline-resize" style={[styles.resizeTarget, {width: big ? 40 : 16, backgroundColor: colors.accent}]} /> end
          </Text>
          <Pressable testID="resize-toggle" onPress={() => setBig(v => !v)} style={smallButton}>
            <Text style={{color: colors.text}}>Resize</Text>
          </Pressable>
        </View>

        <View style={styles.row} testID="shape-visible">
          <Sub>Hide / remove / back: {['mounted', 'hidden', 'removed', 'back'][visibility]}</Sub>
          <Text style={[styles.paragraph, {color: colors.text}]}>
            Before{' '}
            {visibility !== 2 ? (
              <View
                testID="inline-visible"
                style={[
                  styles.resizeTarget,
                  {backgroundColor: colors.primary},
                  visibility === 1 ? {display: 'none'} : null,
                ]}
              />
            ) : null}
            {' '}after
          </Text>
          <Pressable
            testID="visibility-toggle"
            onPress={() => setVisibility(v => (v + 1) % 4)}
            style={smallButton}>
            <Text style={{color: colors.text}}>Next state</Text>
          </Pressable>
        </View>

        <View style={styles.row} testID="shape-tap">
          <Sub>Tap target</Sub>
          <Text accessible={false} style={[styles.paragraph, {color: colors.text}]}>
            Tap <Pressable
              testID="inline-press"
              onPress={() => setTaps(n => n + 1)} style={[styles.tapTarget, {backgroundColor: colors.primary}, big ? {width: 40} : null]} /> here. Taps: {taps}
          </Text>
          {/* Accessibility-independent observable for the UITest: the inline control above is a child of
              `Text`, which iOS does not expose as an accessibility element. */}
          <Text testID="tap-count" accessible accessibilityLabel={`tap-count ${taps}`} style={{fontSize: 1, opacity: 0}}>
            {taps}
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
  image: {width: 20, height: 20},
  tapTarget: {width: 24, height: 16, borderRadius: 8},
  resizeTarget: {width: 16, height: 16, borderRadius: 4},
});
