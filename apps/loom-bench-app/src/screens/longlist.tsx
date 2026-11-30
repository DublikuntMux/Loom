import React from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';
import {useRoute} from '@react-navigation/native';
import {useTheme} from '../theme';
import {ReadyMark, useScreenReady} from '../components/common';
import {mark} from '../bench/probe';

// A long, deterministic, NON-virtualized list: the one case where a snapshot has a real off-screen
// tail to prune. Rows are fixed (no random feed) so before/after replays and pixel compares are
// stable. `loombench://screen/longlist` -> flex-start content (prunable); `longlist-center` sets
// justifyContent: 'center' on the content container, which must make the prune skip that container.
const ROWS = Array.from({length: 60}, (_, index) => ({
  id: `row-${index}`,
  title: `Row ${index + 1} — fixed title`,
  body:
    index % 7 === 0
      ? `שלום עולם shalom world — RTL sample row ${index + 1}`
      : index % 5 === 0
        ? `Emoji row ${index + 1} 🚀🌍❤️✅🔥`
        : `Deterministic body text for row ${index + 1}. It wraps to two lines so the row height is stable.`,
}));

export function LongList() {
  const {colors} = useTheme();
  const route = useRoute();
  const centered = route.name === 'longlist-center';
  // Registers the screen as ready, which is also where the snapshot capture is called.
  useScreenReady(route.name, true);
  return (
    <View style={[styles.root, {backgroundColor: colors.background}]}>
      <Text style={[styles.header, {color: colors.text}]}>Long list {centered ? '(centered)' : ''}</Text>
      <ScrollView
        testID="longlist-scroll"
        contentContainerStyle={[styles.content, centered && {justifyContent: 'center'}]}>
        {ROWS.map(row => (
          <View key={row.id} testID={row.id} style={[styles.row, {backgroundColor: colors.card}]}>
            <Text style={[styles.title, {color: colors.text}]}>{row.title}</Text>
            <Text style={[styles.body, {color: colors.text}]}>{row.body}</Text>
          </View>
        ))}
        {/* A sibling after the list: the prune must never drop a container that this is laid out against. */}
        <View
          testID="longlist-footer"
          onLayout={() => mark('tail_filled', route.name)}
          style={[styles.footer, {backgroundColor: colors.card}]}>
          <Text style={[styles.title, {color: colors.text}]}>Footer after the list</Text>
        </View>
      </ScrollView>
      <ReadyMark id={route.name} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  header: {fontSize: 20, fontWeight: '700', padding: 16},
  content: {paddingBottom: 24, gap: 8},
  row: {marginHorizontal: 12, borderRadius: 12, padding: 14, minHeight: 76},
  title: {fontSize: 16, fontWeight: '600'},
  body: {fontSize: 14, marginTop: 4},
  footer: {marginHorizontal: 12, borderRadius: 12, padding: 16, marginTop: 8},
});
