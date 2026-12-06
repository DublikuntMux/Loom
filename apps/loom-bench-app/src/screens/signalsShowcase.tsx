// Recordings for the Signals post: a live watchlist and a shopping cart. Each exists twice with identical
// layout: `-loom` keeps its state in Loom stores and signals, `-stock` in React state the usual way
// (state in the screen, props down, memoized rows), because stock React Native has no Loom state.
// `renders` counts component bodies that ran; `updates` counts values written.
import React, {memo, useEffect, useMemo, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import Animated, {useDerivedValue, useSharedValue} from 'react-native-reanimated';
import {batch, createStore, useLoomComputed, useLoomSignal} from 'react-native-loom';
import {Screen, useScreenReady} from '../components/common';
import {themedSheet} from '../theme';

const counts = {renders: 0, updates: 0};

/** Zeroes the counters before a screen's first render, not on later ones. */
function useFreshCounts() {
  useState(() => {
    counts.renders = 0;
    counts.updates = 0;
  });
}

const money = (n: number) => n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- watchlist -------------------------------------------------------------------------------------

type Stock = {s: string; name: string; p: number; held: number; hue: number};
const STOCKS: Stock[] = [
  {s: 'AAPL', name: 'Apple', p: 189.43, held: 40, hue: 210},
  {s: 'MSFT', name: 'Microsoft', p: 417.12, held: 12, hue: 200},
  {s: 'NVDA', name: 'NVIDIA', p: 903.55, held: 6, hue: 100},
  {s: 'AMZN', name: 'Amazon', p: 178.2, held: 20, hue: 30},
  {s: 'GOOGL', name: 'Alphabet', p: 152.7, held: 25, hue: 140},
  {s: 'META', name: 'Meta', p: 486.9, held: 8, hue: 220},
  {s: 'TSLA', name: 'Tesla', p: 171.33, held: 30, hue: 0},
  {s: 'NFLX', name: 'Netflix', p: 612.4, held: 5, hue: 350},
  {s: 'AMD', name: 'AMD', p: 164.08, held: 22, hue: 160},
  {s: 'ADBE', name: 'Adobe', p: 497.6, held: 4, hue: 10},
  {s: 'CRM', name: 'Salesforce', p: 291.15, held: 9, hue: 195},
  {s: 'ORCL', name: 'Oracle', p: 124.8, held: 18, hue: 15},
  {s: 'INTC', name: 'Intel', p: 43.21, held: 60, hue: 205},
  {s: 'QCOM', name: 'Qualcomm', p: 169.9, held: 14, hue: 215},
  {s: 'UBER', name: 'Uber', p: 77.64, held: 35, hue: 260},
  {s: 'SHOP', name: 'Shopify', p: 74.3, held: 28, hue: 120},
  {s: 'SPOT', name: 'Spotify', p: 292.5, held: 7, hue: 145},
  {s: 'PYPL', name: 'PayPal', p: 62.18, held: 40, hue: 225},
  {s: 'SQ', name: 'Block', p: 78.9, held: 16, hue: 180},
  {s: 'COIN', name: 'Coinbase', p: 232.4, held: 10, hue: 240},
  {s: 'DIS', name: 'Disney', p: 111.7, held: 20, hue: 250},
  {s: 'NKE', name: 'Nike', p: 94.25, held: 24, hue: 25},
  {s: 'SBUX', name: 'Starbucks', p: 91.6, held: 15, hue: 155},
  {s: 'ABNB', name: 'Airbnb', p: 150.3, held: 11, hue: 355},
  {s: 'SNOW', name: 'Snowflake', p: 168.45, held: 9, hue: 200},
  {s: 'PLTR', name: 'Palantir', p: 24.8, held: 80, hue: 270},
  {s: 'ZM', name: 'Zoom', p: 61.2, held: 22, hue: 215},
  {s: 'ROKU', name: 'Roku', p: 63.7, held: 18, hue: 280},
  {s: 'LYFT', name: 'Lyft', p: 15.9, held: 90, hue: 320},
  {s: 'DASH', name: 'DoorDash', p: 134.2, held: 10, hue: 5},
  {s: 'WMT', name: 'Walmart', p: 60.4, held: 30, hue: 210},
  {s: 'KO', name: 'Coca-Cola', p: 59.8, held: 40, hue: 0},
  {s: 'PEP', name: 'PepsiCo', p: 171.9, held: 12, hue: 215},
  {s: 'MCD', name: "McDonald's", p: 284.5, held: 6, hue: 45},
  {s: 'V', name: 'Visa', p: 278.3, held: 9, hue: 230},
  {s: 'MA', name: 'Mastercard', p: 460.7, held: 4, hue: 20},
  {s: 'JPM', name: 'JPMorgan', p: 196.2, held: 11, hue: 200},
  {s: 'BA', name: 'Boeing', p: 189.1, held: 10, hue: 215},
  {s: 'F', name: 'Ford', p: 12.2, held: 120, hue: 220},
  {s: 'T', name: 'AT&T', p: 17.5, held: 100, hue: 195},
];
const OPEN: Record<string, number> = Object.fromEntries(STOCKS.map(x => [x.s, x.p]));
const TICK_MS = 33;
const PER_TICK = 24;

/** The same seeded walk on both sides: which symbols move and by how much. */
function makeFeed() {
  const next = rng(7);
  return (prices: Record<string, number>) => {
    const moves: Record<string, number> = {};
    for (let i = 0; i < PER_TICK; i++) {
      const stock = STOCKS[Math.floor(next() * STOCKS.length)];
      const base = moves[stock.s] ?? prices[stock.s];
      moves[stock.s] = Math.max(1, base * (1 + (next() - 0.5) * 0.006));
    }
    counts.updates += PER_TICK;
    return moves;
  };
}

/** Shows the counters; it re-reads them twice a second and never counts itself. */
function Meter({loom}: {loom: boolean}) {
  const renders = useLoomSignal(0);
  const updates = useLoomSignal(0);
  const [shown, setShown] = useState({renders: 0, updates: 0});
  useEffect(() => {
    const id = setInterval(() => {
      if (loom) {
        renders.value = counts.renders;
        updates.value = counts.updates;
      } else {
        setShown({renders: counts.renders, updates: counts.updates});
      }
    }, 250);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loom]);
  return (
    <View style={styles.meter}>
      <View style={styles.meterCell}>
        <Text style={styles.meterLabel}>Values written</Text>
        <Text style={styles.meterValue}>{loom ? updates.value : shown.updates}</Text>
      </View>
      <View style={styles.meterCell}>
        <Text style={styles.meterLabel}>Component renders</Text>
        <Text style={[styles.meterValue, styles.meterAccent]}>{loom ? renders.value : shown.renders}</Text>
      </View>
    </View>
  );
}

const marketStore = createStore(
  Object.fromEntries(STOCKS.map(x => [x.s, {price: x.p}])) as Record<string, {price: number}>,
);

function LoomStockRow({stock}: {stock: Stock}) {
  counts.renders++;
  const q = marketStore[stock.s];
  return (
    <View style={styles.row}>
      <View style={[styles.badge, {backgroundColor: `hsl(${stock.hue}, 55%, 42%)`}]}>
        <Text style={styles.badgeText}>{stock.s[0]}</Text>
      </View>
      <View style={styles.rowMid}>
        <Text style={styles.sym}>{stock.s}</Text>
        <Text style={styles.name}>{stock.name}</Text>
      </View>
      <Text style={styles.price}>{'$' + money(q.price)}</Text>
      <View style={[styles.pill, {backgroundColor: q.price >= OPEN[stock.s] ? '#1f9d55' : '#d64545'}]}>
        <Text style={styles.pillText}>
          {(q.price >= OPEN[stock.s] ? '+' : '') + (((q.price - OPEN[stock.s]) / OPEN[stock.s]) * 100).toFixed(2) + '%'}
        </Text>
      </View>
    </View>
  );
}

export function TickerLoom() {
  useFreshCounts();
  useScreenReady('ticker-loom', true);
  counts.renders++;
  const total = useLoomComputed(() => STOCKS.reduce((sum, x) => sum + marketStore[x.s].price * x.held, 0));
  useEffect(() => {
    const feed = makeFeed();
    const prices = {...OPEN};
    const id = setInterval(() => {
      const moves = feed(prices);
      Object.assign(prices, moves);
      batch(() => {
        for (const sym in moves) {
          marketStore[sym].price = moves[sym];
        }
      });
    }, TICK_MS);
    return () => clearInterval(id);
  }, []);
  return (
    <Screen>
      <View style={styles.head}>
        <Text style={styles.headLabel}>Portfolio value</Text>
        <Text style={styles.headValue}>{'$' + money(total.value)}</Text>
      </View>
      <Meter loom />
      <ScrollView>
        {STOCKS.map(x => (
          <LoomStockRow key={x.s} stock={x} />
        ))}
      </ScrollView>
    </Screen>
  );
}

const StockRow = memo(function StockRow({stock, price}: {stock: Stock; price: number}) {
  counts.renders++;
  const up = price >= OPEN[stock.s];
  return (
    <View style={styles.row}>
      <View style={[styles.badge, {backgroundColor: `hsl(${stock.hue}, 55%, 42%)`}]}>
        <Text style={styles.badgeText}>{stock.s[0]}</Text>
      </View>
      <View style={styles.rowMid}>
        <Text style={styles.sym}>{stock.s}</Text>
        <Text style={styles.name}>{stock.name}</Text>
      </View>
      <Text style={styles.price}>{'$' + money(price)}</Text>
      <View style={[styles.pill, {backgroundColor: up ? '#1f9d55' : '#d64545'}]}>
        <Text style={styles.pillText}>
          {(up ? '+' : '') + (((price - OPEN[stock.s]) / OPEN[stock.s]) * 100).toFixed(2) + '%'}
        </Text>
      </View>
    </View>
  );
});

export function TickerStock() {
  useFreshCounts();
  useScreenReady('ticker-stock', true);
  counts.renders++;
  const [prices, setPrices] = useState<Record<string, number>>(OPEN);
  useEffect(() => {
    const feed = makeFeed();
    let current = OPEN;
    const id = setInterval(() => {
      current = {...current, ...feed(current)};
      setPrices(current);
    }, TICK_MS);
    return () => clearInterval(id);
  }, []);
  const total = useMemo(() => STOCKS.reduce((sum, x) => sum + prices[x.s] * x.held, 0), [prices]);
  return (
    <Screen>
      <View style={styles.head}>
        <Text style={styles.headLabel}>Portfolio value</Text>
        <Text style={styles.headValue}>{'$' + money(total)}</Text>
      </View>
      <Meter loom={false} />
      <ScrollView>
        {STOCKS.map(x => (
          <StockRow key={x.s} stock={x} price={prices[x.s]} />
        ))}
      </ScrollView>
    </Screen>
  );
}

// ---- cart ------------------------------------------------------------------------------------------

type Item = {id: string; name: string; note: string; price: number; icon: string};
const ITEMS: Item[] = [
  {id: 'beans', name: 'Ethiopia Yirgacheffe', note: 'Whole beans, 250 g', price: 14.5, icon: '☕'},
  {id: 'kettle', name: 'Gooseneck kettle', note: 'Matte black, 0.9 L', price: 39.0, icon: '🫖'},
  {id: 'filter', name: 'Paper filters', note: 'V60, pack of 100', price: 6.5, icon: '📄'},
  {id: 'scale', name: 'Brew scale', note: '0.1 g, with timer', price: 29.0, icon: '⚖️'},
  {id: 'mug', name: 'Stoneware mug', note: 'Speckled white', price: 12.0, icon: '🥣'},
  {id: 'grinder', name: 'Hand grinder', note: 'Steel burrs', price: 54.0, icon: '⚙️'},
];
const FREE_AT = 75;

const cartStore = createStore({qty: Object.fromEntries(ITEMS.map(i => [i.id, 0])) as Record<string, number>});
const subtotalOf = (qty: Record<string, number>) => ITEMS.reduce((sum, i) => sum + i.price * qty[i.id], 0);
const countOf = (qty: Record<string, number>) => ITEMS.reduce((sum, i) => sum + qty[i.id], 0);

function Stepper({qty, onChange}: {qty: number; onChange: (delta: number) => void}) {
  return (
    <View style={styles.stepper}>
      <Pressable style={styles.stepBtn} onPress={() => onChange(-1)}>
        <Text style={styles.stepText}>−</Text>
      </Pressable>
      <Text style={styles.qty}>{qty}</Text>
      <Pressable style={[styles.stepBtn, styles.stepPlus]} onPress={() => onChange(1)}>
        <Text style={[styles.stepText, styles.stepPlusText]}>+</Text>
      </Pressable>
    </View>
  );
}

function LoomCartRow({item}: {item: Item}) {
  counts.renders++;
  return (
    <View style={styles.cartRow}>
      <View style={styles.thumb}>
        <Text style={styles.thumbText}>{item.icon}</Text>
      </View>
      <View style={styles.rowMid}>
        <Text style={styles.sym}>{item.name}</Text>
        <Text style={styles.name}>{item.note + '  ·  $' + item.price.toFixed(2)}</Text>
      </View>
      <View style={styles.stepper}>
        <Pressable style={styles.stepBtn} onPress={() => (cartStore.qty[item.id] = Math.max(0, cartStore.qty[item.id] - 1))}>
          <Text style={styles.stepText}>−</Text>
        </Pressable>
        <Text style={styles.qty}>{cartStore.qty[item.id]}</Text>
        <Pressable style={[styles.stepBtn, styles.stepPlus]} onPress={() => (cartStore.qty[item.id] += 1)}>
          <Text style={[styles.stepText, styles.stepPlusText]}>+</Text>
        </Pressable>
      </View>
    </View>
  );
}

export function CartLoom() {
  useFreshCounts();
  useScreenReady('cart-loom', true);
  counts.renders++;
  const subtotal = useLoomComputed(() => subtotalOf(cartStore.qty));
  const count = useLoomComputed(() => countOf(cartStore.qty));
  useEffect(() => {
    for (const i of ITEMS) {
      cartStore.qty[i.id] = 0;
    }
  }, []);
  return (
    <Screen>
      <View style={styles.cartHead}>
        <View>
          <Text style={styles.headLabel}>Your cart</Text>
          <Text style={styles.headValue}>{'$' + money(subtotal.value)}</Text>
        </View>
        <View style={styles.badgeWrap}>
          <Text style={styles.bag}>🛍️</Text>
          <View style={[styles.cartBadge, {opacity: count.value > 0 ? 1 : 0}]}>
            <Text style={styles.cartBadgeText}>{count.value}</Text>
          </View>
        </View>
      </View>
      <View style={styles.shipWrap}>
        <Text style={styles.shipText}>
          {subtotal.value >= FREE_AT ? 'Free delivery unlocked' : '$' + (FREE_AT - subtotal.value).toFixed(2) + ' away from free delivery'}
        </Text>
        <View style={styles.track}>
          <View style={[styles.fill, {width: Math.min(subtotal.value / FREE_AT, 1) * 100 + '%', backgroundColor: subtotal.value >= FREE_AT ? '#1f9d55' : '#61dafb'}]} />
        </View>
      </View>
      <Meter loom />
      <ScrollView>
        {ITEMS.map(i => (
          <LoomCartRow key={i.id} item={i} />
        ))}
      </ScrollView>
    </Screen>
  );
}

const StockCartRow = memo(function StockCartRow({item, qty, onChange}: {item: Item; qty: number; onChange: (id: string, d: number) => void}) {
  counts.renders++;
  return (
    <View style={styles.cartRow}>
      <View style={styles.thumb}>
        <Text style={styles.thumbText}>{item.icon}</Text>
      </View>
      <View style={styles.rowMid}>
        <Text style={styles.sym}>{item.name}</Text>
        <Text style={styles.name}>{item.note + '  ·  $' + item.price.toFixed(2)}</Text>
      </View>
      <Stepper qty={qty} onChange={d => onChange(item.id, d)} />
    </View>
  );
});

export function CartStock() {
  useFreshCounts();
  useScreenReady('cart-stock', true);
  counts.renders++;
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries(ITEMS.map(i => [i.id, 0])));
  const change = React.useCallback((id: string, d: number) => setQty(q => ({...q, [id]: Math.max(0, q[id] + d)})), []);
  const subtotal = subtotalOf(qty);
  const count = countOf(qty);
  return (
    <Screen>
      <View style={styles.cartHead}>
        <View>
          <Text style={styles.headLabel}>Your cart</Text>
          <Text style={styles.headValue}>{'$' + money(subtotal)}</Text>
        </View>
        <View style={styles.badgeWrap}>
          <Text style={styles.bag}>🛍️</Text>
          <View style={[styles.cartBadge, {opacity: count > 0 ? 1 : 0}]}>
            <Text style={styles.cartBadgeText}>{count}</Text>
          </View>
        </View>
      </View>
      <View style={styles.shipWrap}>
        <Text style={styles.shipText}>
          {subtotal >= FREE_AT ? 'Free delivery unlocked' : '$' + (FREE_AT - subtotal).toFixed(2) + ' away from free delivery'}
        </Text>
        <View style={styles.track}>
          <View style={[styles.fill, {width: Math.min(subtotal / FREE_AT, 1) * 100 + '%', backgroundColor: subtotal >= FREE_AT ? '#1f9d55' : '#61dafb'}]} />
        </View>
      </View>
      <Meter loom={false} />
      <ScrollView>
        {ITEMS.map(i => (
          <StockCartRow key={i.id} item={i} qty={qty[i.id]} onChange={change} />
        ))}
      </ScrollView>
    </Screen>
  );
}

const styles = themedSheet(c => StyleSheet.create({
  head: {paddingHorizontal: 20, paddingTop: 14, paddingBottom: 6},
  headLabel: {fontSize: 13, color: c.sub, fontWeight: '500'},
  headValue: {fontSize: 34, fontWeight: '700', color: c.text, letterSpacing: -0.5},
  meter: {flexDirection: 'row', marginHorizontal: 16, marginVertical: 8, borderRadius: 12, backgroundColor: c.card, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border},
  meterCell: {flex: 1, paddingVertical: 8, paddingHorizontal: 14},
  meterLabel: {fontSize: 11, color: c.sub, fontWeight: '500'},
  meterValue: {fontSize: 20, fontWeight: '700', color: c.text, fontVariant: ['tabular-nums']},
  meterAccent: {color: c.primary},
  row: {flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border},
  rowMid: {flex: 1},
  badge: {width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center'},
  badgeText: {color: '#fff', fontWeight: '700', fontSize: 16},
  sym: {fontSize: 16, fontWeight: '600', color: c.text},
  name: {fontSize: 12, color: c.sub},
  price: {fontSize: 16, fontWeight: '600', color: c.text, fontVariant: ['tabular-nums']},
  pill: {width: 76, paddingVertical: 5, borderRadius: 8, alignItems: 'center'},
  pillText: {color: '#fff', fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums']},
  cartHead: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 14},
  badgeWrap: {width: 48, height: 48, alignItems: 'center', justifyContent: 'center'},
  bag: {fontSize: 32},
  cartBadge: {position: 'absolute', top: 0, right: 0, minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center', backgroundColor: '#d64545'},
  cartBadgeText: {color: '#fff', fontSize: 12, fontWeight: '700'},
  shipWrap: {paddingHorizontal: 20, paddingTop: 8, gap: 6},
  shipText: {fontSize: 13, color: c.sub, fontWeight: '500'},
  track: {height: 8, borderRadius: 4, backgroundColor: c.border, overflow: 'hidden'},
  fill: {height: 8, borderRadius: 4},
  cartRow: {flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border},
  thumb: {width: 48, height: 48, borderRadius: 12, backgroundColor: c.card, alignItems: 'center', justifyContent: 'center'},
  thumbText: {fontSize: 26},
  stepper: {flexDirection: 'row', alignItems: 'center', gap: 4},
  stepBtn: {width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: c.card, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border},
  stepPlus: {backgroundColor: c.primary, borderColor: c.primary},
  stepText: {fontSize: 18, color: c.text, fontWeight: '600'},
  stepPlusText: {color: c.onPrimary},
  qty: {width: 26, textAlign: 'center', fontSize: 16, fontWeight: '600', color: c.text, fontVariant: ['tabular-nums']},
}));

// ---- the Reanimated version of one live number, as shown in the post --------------------------------

export function ReanimatedPrice() {
  useScreenReady('reanimated-price', true);
  const price = useSharedValue(0);
  const label = useDerivedValue(() => '$' + price.value.toFixed(2));
  useEffect(() => {
    let n = 100;
    const id = setInterval(() => {
      n += 0.37;
      price.value = n;
    }, 100);
    return () => clearInterval(id);
  }, [price]);
  return (
    <Screen>
      <View style={styles.head}>
        <Text style={styles.headLabel}>Formatted, with useDerivedValue</Text>
        <Animated.Text style={styles.headValue}>{label}</Animated.Text>
        <Text style={[styles.headLabel, {marginTop: 24}]}>The shared value itself</Text>
        <Animated.Text style={styles.headValue}>{price}</Animated.Text>
      </View>
    </Screen>
  );
}
