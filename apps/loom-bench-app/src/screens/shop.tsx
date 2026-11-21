import React, {memo, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Pressable, ScrollView, SectionList, StyleSheet, Text, View} from 'react-native';
import {useQuery} from '@tanstack/react-query';
import {useNavigation, useRoute} from '@react-navigation/native';
import PagerView from 'react-native-pager-view';
import Animated, {FadeIn, FadeOut, LinearTransition, useAnimatedStyle, useSharedValue, withSpring} from 'react-native-reanimated';
import {api, type Page, type Product} from '../api';
import {registerController} from '../bench/bridge';
import {goToScreen} from '../nav/registry';
import {Body, Button, ErrorScreen, ReadyMark, RemoteImage, Screen, Sub, Title, useReadyAfter} from '../components/common';
import {useTheme} from '../theme';
import {GestureDetector, useTapGesture} from 'react-native-gesture-handler';

const CATEGORIES = ['Home', 'Outdoor', 'Audio', 'Office', 'Fashion', 'Kitchen'];

const ProductCard = memo(function ProductCard({p, onOpen, onLayout}: {p: Product; onOpen: (p: Product) => void; onLayout?: () => void}) {
  const {colors} = useTheme();
  const s = useSharedValue(1);
  const style = useAnimatedStyle(() => ({transform: [{scale: s.value}]}));
  const tap = useTapGesture({
    runOnJS: true,
    onBegin: () => {
      s.value = withSpring(0.97, {duration: 100});
    },
    onFinalize: () => {
      s.value = withSpring(1, {duration: 150});
    },
    onActivate: () => onOpen(p),
  });
  return (
    <GestureDetector gesture={tap}>
      <Animated.View testID={`product-${p.id}`} onLayout={onLayout} style={[styles.card, {backgroundColor: colors.card}, style]}>
        <RemoteImage url={p.image} size={256} style={styles.cardImage} />
        <View style={{padding: 8}}>
          <Title style={{fontSize: 14}}>{p.title}</Title>
          <Sub>
            ★ {p.rating.toFixed(1)} ({p.reviewCount})
          </Sub>
          <Title style={{color: colors.primary}}>${p.price.toFixed(2)}</Title>
        </View>
      </Animated.View>
    </GestureDetector>
  );
});

export function Shop() {
  const nav = useNavigation<any>();
  const {colors} = useTheme();
  const [selected, setSelected] = useState<string[]>([]);
  const q = useQuery({queryKey: ['products'], queryFn: () => api<Page<Product>>('/products?limit=100')});
  const hit = useReadyAfter('shop', 3, !!q.data);
  const listRef = useRef<SectionList>(null);
  useEffect(
    () => registerController('shop', {scrollToTop: () => listRef.current?.getScrollResponder()?.scrollTo({y: 0, animated: false})}),
    [],
  );
  const open = useCallback((p: Product) => nav.navigate('product', {productId: p.id}), [nav]);

  // Sections by category, two products per row: a grid inside a SectionList with sticky headers.
  const sections = useMemo(() => {
    const byCat = new Map<string, Product[]>();
    for (const p of q.data?.items ?? []) {
      if (selected.length && !selected.includes(p.category)) {
        continue;
      }
      byCat.set(p.category, [...(byCat.get(p.category) ?? []), p]);
    }
    return [...byCat.entries()].map(([title, items]) => {
      const rows: Product[][] = [];
      for (let i = 0; i < items.length; i += 2) {
        rows.push(items.slice(i, i + 2));
      }
      return {title, data: rows};
    });
  }, [q.data, selected]);

  if (q.isError) {
    return <ErrorScreen message={String(q.error)} onRetry={() => q.refetch()} />;
  }
  let firstRows = 0;
  return (
    <Screen>
      <View style={[styles.filters, {backgroundColor: colors.card}]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap: 8, paddingHorizontal: 12}}>
          {CATEGORIES.map(c => {
            const on = selected.includes(c);
            return (
              <Pressable
                key={c}
                testID={`filter-${c}`}
                onPress={() => setSelected(s => (s.includes(c) ? s.filter(x => x !== c) : [...s, c]))}
                style={[styles.chip, {backgroundColor: on ? colors.primary : colors.bg}]}>
                <Text style={{color: on ? '#fff' : colors.text}}>{c}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
      <SectionList
        ref={listRef}
        testID="shop-list"
        sections={sections}
        stickySectionHeadersEnabled
        keyExtractor={(row, i) => `${row[0].id}-${i}`}
        renderSectionHeader={({section}) => (
          <View style={[styles.sectionHeader, {backgroundColor: colors.bg}]}>
            <Title>{section.title}</Title>
          </View>
        )}
        renderItem={({item: row}) => {
          const cb = firstRows++ < 3 ? hit : undefined;
          return (
            <Animated.View layout={LinearTransition} entering={FadeIn} exiting={FadeOut} style={styles.row}>
              {row.map((p, i) => (
                <ProductCard key={p.id} p={p} onOpen={open} onLayout={i === 0 ? cb : undefined} />
              ))}
            </Animated.View>
          );
        }}
      />
      <ReadyMark id="shop" />
    </Screen>
  );
}

function Accordion({title, children, testID}: {title: string; children: React.ReactNode; testID: string}) {
  const [open, setOpen] = useState(false);
  const {colors} = useTheme();
  return (
    <View style={[styles.accordion, {borderColor: colors.border}]}>
      <Pressable testID={testID} onPress={() => setOpen(o => !o)} style={styles.accordionHead}>
        <Title>{title}</Title>
        <Text style={{color: colors.sub}}>{open ? '–' : '+'}</Text>
      </Pressable>
      {open ? <View style={{paddingBottom: 12}}>{children}</View> : null}
    </View>
  );
}

export function ProductScreen() {
  const route = useRoute<any>();
  const id: number = route.params?.productId ?? 11;
  const {colors} = useTheme();
  const q = useQuery({queryKey: ['product', id], queryFn: () => api<Product>(`/products/${id}`)});
  const [variant, setVariant] = useState<Record<string, string>>({});
  const [page, setPage] = useState(0);
  const hit = useReadyAfter('product', 2, !!q.data);
  if (q.isError) {
    return <ErrorScreen message={String(q.error)} />;
  }
  const p = q.data;
  return (
    <Screen>
      <ScrollView testID="product-scroll" contentContainerStyle={{paddingBottom: 40}}>
        {p ? (
          <>
            <PagerView testID="carousel" style={styles.pager} initialPage={0} onPageSelected={e => setPage(e.nativeEvent.position)} onLayout={hit}>
              {p.gallery.map(g => (
                <View key={g} collapsable={false}>
                  <RemoteImage url={g} size={512} ratio={1.2} style={{flex: 1}} />
                </View>
              ))}
            </PagerView>
            <View style={styles.dots}>
              {p.gallery.map((g, i) => (
                <View key={g} style={[styles.dot, {backgroundColor: i === page ? colors.primary : colors.border}]} />
              ))}
            </View>
            <View style={{padding: 16}} onLayout={hit}>
              <Title style={{fontSize: 22}}>{p.title}</Title>
              <Title style={{color: colors.primary, marginVertical: 6}}>${p.price.toFixed(2)}</Title>
              {p.variants.map(v => (
                <View key={v.kind} style={{marginVertical: 6}}>
                  <Sub>{v.kind}</Sub>
                  <View style={styles.variants}>
                    {v.values.map(val => (
                      <Pressable
                        key={val}
                        onPress={() => setVariant(s => ({...s, [v.kind]: val}))}
                        style={[styles.chip, {backgroundColor: variant[v.kind] === val ? colors.primary : colors.card, borderColor: colors.border, borderWidth: 1}]}>
                        <Text style={{color: variant[v.kind] === val ? '#fff' : colors.text}}>{val}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              ))}
              <Button label="Add to cart" onPress={() => {}} style={{marginTop: 12}} />
            </View>
            <Accordion title="Description" testID="acc-description">
              <Body>{p.description}</Body>
            </Accordion>
            <Accordion title="Specifications" testID="acc-specs">
              {p.specs.map(s => (
                <View key={s.key} style={styles.spec}>
                  <Sub>{s.key}</Sub>
                  <Body>{s.value}</Body>
                </View>
              ))}
            </Accordion>
            <Accordion title="Shipping & returns" testID="acc-shipping">
              <Body>{p.shipping}</Body>
              <Body style={{marginTop: 8}}>{p.returns}</Body>
            </Accordion>
            <Accordion title={`Reviews (${p.reviewCount})`} testID="acc-reviews">
              {(p.reviews ?? []).map(r => (
                <View key={r.id} style={{marginBottom: 12}}>
                  <Title style={{fontSize: 14}}>
                    {r.author.name} {'★'.repeat(r.rating)}
                  </Title>
                  <Body>{r.text}</Body>
                </View>
              ))}
            </Accordion>
          </>
        ) : null}
      </ScrollView>
      <ReadyMark id="product" />
    </Screen>
  );
}

// goToScreen is re-exported for suites that open products without a touch.
export {goToScreen};

const styles = StyleSheet.create({
  filters: {paddingVertical: 8},
  chip: {paddingHorizontal: 14, paddingVertical: 8, borderRadius: 18},
  sectionHeader: {paddingHorizontal: 12, paddingVertical: 8},
  row: {flexDirection: 'row', paddingHorizontal: 8},
  card: {flex: 1, margin: 4, borderRadius: 12, overflow: 'hidden'},
  cardImage: {width: '100%', aspectRatio: 1},
  pager: {height: 300},
  dots: {flexDirection: 'row', justifyContent: 'center', gap: 6, marginTop: 8},
  dot: {width: 8, height: 8, borderRadius: 4},
  variants: {flexDirection: 'row', gap: 8, marginTop: 6},
  accordion: {borderTopWidth: StyleSheet.hairlineWidth, marginHorizontal: 16},
  accordionHead: {flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 14},
  spec: {flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4},
});
