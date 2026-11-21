import React, {useDeferredValue, useEffect, useMemo, useState, useTransition} from 'react';
import {Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {FlashList} from '@shopify/flash-list';
import {useQuery} from '@tanstack/react-query';
import {useNavigation} from '@react-navigation/native';
import {api, type Page, type SearchItem} from '../api';
import {Body, ErrorScreen, ReadyMark, Screen, Separator, Sub, Title, useReadyAfter} from '../components/common';
import {registerController} from '../bench/bridge';
import {emit} from '../bench/events';
import {useSession} from '../store';
import {useTheme} from '../theme';

// 5,000 searchable items: loaded once (10 pages of 500), filtered locally on every keystroke with a
// transition, plus a debounced server query for the "remote" results, as search screens do.
export function Search() {
  const {colors} = useTheme();
  const nav = useNavigation<any>();
  const [query, setQuery] = useState('');
  const deferred = useDeferredValue(query);
  const [, startTransition] = useTransition();
  const [debounced, setDebounced] = useState('');
  const recent = useSession(s => s.recentSearches);
  const addRecent = useSession(s => s.addRecent);

  // The first page paints the screen; the full 5,000-item index loads behind it for local filtering.
  const first = useQuery({queryKey: ['search-first'], queryFn: () => api<Page<SearchItem>>('/search/all?limit=50')});
  const all = useQuery({
    queryKey: ['search-all'],
    enabled: !!first.data,
    queryFn: async () => {
      const items: SearchItem[] = [];
      let cursor: string | null = '0';
      while (cursor !== null) {
        const page: Page<SearchItem> = await api<Page<SearchItem>>(`/search/all?limit=500&cursor=${cursor}`);
        items.push(...page.items);
        cursor = page.nextCursor;
      }
      return items;
    },
  });
  const remote = useQuery({
    queryKey: ['search', debounced],
    enabled: debounced.length > 0,
    queryFn: () => api<{items: SearchItem[]}>(`/search?q=${encodeURIComponent(debounced)}`),
  });

  useEffect(() => {
    const t = setTimeout(() => startTransition(() => setDebounced(query)), 250);
    return () => clearTimeout(t);
  }, [query]);

  const results = useMemo(() => {
    const term = deferred.toLowerCase();
    if (!term || !all.data) {
      return (all.data ?? first.data?.items ?? []).slice(0, 50);
    }
    const out: SearchItem[] = [];
    for (const it of all.data) {
      if (it.title.toLowerCase().includes(term)) {
        out.push(it);
        if (out.length >= 200) {
          break;
        }
      }
    }
    return out;
  }, [deferred, all.data, first.data]);

  useEffect(() => emit('search-render'), [results]);
  useEffect(() => registerController('search', {setQuery}), []);
  const hit = useReadyAfter('search', 8, !!first.data);

  if (first.isError) {
    return <ErrorScreen message={String(first.error)} onRetry={() => first.refetch()} />;
  }
  return (
    <Screen>
      <TextInput
        testID="search-input"
        value={query}
        onChangeText={setQuery}
        onSubmitEditing={() => query && addRecent(query)}
        placeholder="Search 5,000 items"
        placeholderTextColor={colors.sub}
        autoCorrect={false}
        autoCapitalize="none"
        style={[styles.input, {color: colors.text, backgroundColor: colors.card, borderColor: colors.border}]}
      />
      {!query && recent.length ? (
        <View style={styles.recents}>
          {recent.map(r => (
            <Pressable key={r} onPress={() => setQuery(r)} style={[styles.chip, {backgroundColor: colors.card}]}>
              <Text style={{color: colors.text}}>{r}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {remote.data ? <Sub style={{paddingHorizontal: 16, paddingBottom: 4}}>{remote.data.items.length} server results</Sub> : null}
      <FlashList
        testID="search-results"
        data={results}
        keyExtractor={i => String(i.id)}
        keyboardShouldPersistTaps="handled"
        ItemSeparatorComponent={Separator}
        renderItem={({item, index}) => (
          <Pressable
            testID={`result-${item.id}`}
            onLayout={index < 8 ? hit : undefined}
            onPress={() => {
              addRecent(query || item.title);
              nav.navigate('feed-detail', {postId: item.id});
            }}
            style={styles.result}>
            <Title style={{fontSize: 15}}>{item.title}</Title>
            <Body lines={1}>{item.subtitle}</Body>
            <Sub>{item.kind}</Sub>
          </Pressable>
        )}
      />
      <ReadyMark id="search" />
    </Screen>
  );
}

const styles = StyleSheet.create({
  input: {margin: 12, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10, fontSize: 16, borderWidth: StyleSheet.hairlineWidth},
  recents: {flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 12, paddingBottom: 8},
  chip: {paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16},
  result: {paddingHorizontal: 16, paddingVertical: 10, gap: 2},
});
