// Specialized per-commit benchmarks (see bench/commits.js): each scenario is scripted from JS, with
// no touch input, so every step produces the same commits on both renderers. The phase recorder
// (src/bench/phase.ts, profiling builds) records every commit; the controller emits the rows.
import React, {memo, useCallback, useEffect, useRef, useState} from 'react';
import {FlatList, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {LegendList, type LegendListRef} from '@legendapp/list/react-native';
import {RemoteImage, ReadyMark, Screen, useScreenReady} from '../components/common';
import {registerController} from '../bench/bridge';
import {log, logW1Stats} from '../bench/probe';
import {takeCommitLines, takeFiberLine} from '../bench/phase';

// The block runtime of the Loom JS renderer (a no-op arm elsewhere: blocks are only used when asked for).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const Block = require('react-native/Libraries/Renderer/loom/LoomBlock') as {
  defineBlock(spec: unknown): unknown;
  slot(index: number): unknown;
  hole(index: number): unknown;
};

type Phase = {setStep(step: number): void; clear(): void};
const phase = () => (globalThis as {__loomPhase?: Phase}).__loomPhase;

const COLORS = ['#1d9bf0', '#7856ff', '#f4511e', '#0b8043', '#e67c73', '#8e24aa', '#fbbc04'];
const WORDS = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet', 'kilo', 'lima'];
const text = (i: number, n: number) => Array.from({length: n}, (_, k) => WORDS[(i * 7 + k * 3) % WORDS.length]).join(' ');
const noop = () => {};
const ROW_HEIGHT = 88;

const styles = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', padding: 8, height: ROW_HEIGHT, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#8883'},
  avatar: {width: 48, height: 48, borderRadius: 24, overflow: 'hidden'},
  col: {flex: 1, marginHorizontal: 10},
  title: {fontSize: 15, fontWeight: '600', color: '#111'},
  body: {fontSize: 13, color: '#444', marginTop: 2},
  bodyAlt: {color: '#06c'},
  meta: {flexDirection: 'row', alignItems: 'center', marginTop: 4},
  dot: {height: 8, borderRadius: 4, marginRight: 6},
  small: {fontSize: 12, color: '#666'},
  button: {paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, borderWidth: 1, borderColor: '#8885'},
  heavy: {padding: 8},
  card: {borderLeftWidth: 4, backgroundColor: '#fafafa', padding: 8, marginBottom: 8, borderRadius: 6},
  cardHead: {flexDirection: 'row', alignItems: 'center'},
  cardBody: {flexDirection: 'row', marginVertical: 6},
  stat: {flex: 1, padding: 6, marginRight: 6, borderRadius: 4},
  statText: {fontSize: 14, color: '#fff'},
  bar: {height: 4, backgroundColor: '#fff5', marginTop: 4},
  barFill: {height: 4, backgroundColor: '#fff'},
});

// Hand-written blocks (phase 0 of the fiber-block plan): the same host trees as Row and the heavy card, with
// the components (RemoteImage, Pressable) left as holes. Props are the native props RN's View / Text produce.
const TEXT = {accessible: false, allowFontScaling: true, ellipsizeMode: 'tail'};
const V = (props: object, children: unknown[] = []) => ['RCTView', props, children];
const T = (props: object, children: unknown[] = []) => ['RCTText', {...TEXT, ...props}, children];
const {slot, hole} = Block;
const block = (type: string, desc: unknown, v: unknown[], ...children: React.ReactNode[]) =>
  React.createElement(type as unknown as React.ElementType, {desc, v}, ...children.map(child => React.createElement('LoomSlot' as unknown as React.ElementType, null, child)));

const LABEL = (label: string) => Block.defineBlock(T({style: styles.small}, [label]));
const LIKE = LABEL('Like');
const OPEN = LABEL('Open');
const ROW_BLOCK = Block.defineBlock(
  V({style: styles.row}, [
    hole(0),
    V({style: styles.col}, [
      T({numberOfLines: 1, style: styles.title}, [slot(0)]),
      T({numberOfLines: 2, style: slot(1)}, [slot(2)]),
      V({style: styles.meta}, [V({style: slot(3)}), T({style: styles.small}, [slot(4)])]),
    ]),
    hole(1),
  ]),
);
const CARD_BLOCK = Block.defineBlock(
  V({style: slot(0)}, [
    V({style: styles.cardHead}, [hole(0), V({style: styles.col}, [T({style: styles.title}, [slot(1)]), T({style: styles.small}, [slot(2)])])]),
    V({style: styles.cardBody}, [0, 1, 2].map(k => V({style: slot(3 + k)}, [T({style: styles.statText}, [slot(6 + k)]), V({style: styles.bar}, [V({style: slot(9 + k)})])]))),
    hole(1),
  ]),
);

const RowAsBlock = memo(function RowAsBlock({i, tick = 0}: {i: number; tick?: number}) {
  return block(
    'LoomBlock',
    ROW_BLOCK,
    [`#${i} ${text(i, 4)}`, [styles.body, tick % 2 ? styles.bodyAlt : null], text(i + 1, 14), [styles.dot, {backgroundColor: COLORS[(i + tick) % COLORS.length], width: 8 + (tick % 4)}], `${i * 3 + tick} likes`],
    <RemoteImage url={`/img/row${i % 60}/`} size={128} style={styles.avatar} />,
    <Pressable onPress={noop} style={styles.button}>
      {block('LoomBlock', LIKE, [])}
    </Pressable>,
  );
});

function HeavyAsBlock() {
  return (
    <View style={styles.heavy}>
      {Array.from({length: 60}, (_, i) =>
        block(
          'LoomBlock',
          CARD_BLOCK,
          [
            [styles.card, {borderLeftColor: COLORS[i % COLORS.length], marginTop: i % 3}],
            `Card ${i}`,
            text(i, 3),
            ...[0, 1, 2].map(k => [styles.stat, {backgroundColor: COLORS[(i + k) % COLORS.length], opacity: 0.6 + k * 0.1}]),
            ...[0, 1, 2].map(k => `${i * 11 + k}`),
            ...[0, 1, 2].map(k => [styles.barFill, {width: 20 + ((i * 7 + k * 13) % 60)}]),
          ],
          <RemoteImage url={`/img/card${i % 40}/`} size={128} style={styles.avatar} />,
          <Pressable onPress={noop} style={styles.button}>
            {block('LoomBlock', OPEN, [])}
          </Pressable>,
        ),
      ).map((el, i) => React.cloneElement(el, {key: i}))}
    </View>
  );
}

// A realistic row: avatar image, title and body text, nested views, a pressable.
const Row = memo(function Row({i, tick = 0}: {i: number; tick?: number}) {
  return (
    <View style={styles.row}>
      <RemoteImage url={`/img/row${i % 60}/`} size={128} style={styles.avatar} />
      <View style={styles.col}>
        <Text style={styles.title} numberOfLines={1}>{`#${i} ${text(i, 4)}`}</Text>
        <Text style={[styles.body, tick % 2 ? styles.bodyAlt : null]} numberOfLines={2}>{text(i + 1, 14)}</Text>
        <View style={styles.meta}>
          <View style={[styles.dot, {backgroundColor: COLORS[(i + tick) % COLORS.length], width: 8 + (tick % 4)}]} />
          <Text style={styles.small}>{`${i * 3 + tick} likes`}</Text>
        </View>
      </View>
      <Pressable onPress={noop} style={styles.button}>
        <Text style={styles.small}>Like</Text>
      </Pressable>
    </View>
  );
});

const ROWS = 400;
const DATA = Array.from({length: ROWS}, (_, i) => ({id: String(i), i}));


/** Shapes for the W1 differential check: what the host config creates must not depend on the elisions. */
/** Renders nothing on its first pass and a view after an effect: a hole whose host children appear later (like ReadyMark). */
function Late() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setReady(true);
  }, []);
  return ready ? <View style={{height: 3}} /> : null;
}

function PlainRow({label, extra}: {label: string; extra?: boolean}) {
  return (
    <View style={{height: 8}}>
      <Text>{label}</Text>
      {extra ? <Text>extra</Text> : null}
    </View>
  );
}
function HookRow({label}: {label: string}) {
  const [n] = React.useState(1);
  return (
    <View>
      <Text>
        {label} {n}
      </Text>
    </View>
  );
}
function NullRow({show}: {show: boolean}) {
  return show ? <Text>shown</Text> : null;
}
function ArrayRow() {
  return [<Text key="a">a</Text>, <Text key="b">b</Text>] as never;
}
function KeyedChildRow() {
  return <View key="k"><Text>keyed child</Text></View>;
}

/** Refs used by the differential shapes: after a mount each must be set, after the unmount cleared. */
const DIFF_REFS: {current: unknown}[] = [{current: null}, {current: null}, {current: null}];
const DIFF_CALLS: string[] = [];

const TEXT_DIFF_STYLE = {color: 'red', fontSize: 14};
const TEXT_DIFF_CASES: Array<() => React.ReactElement> = [
  () => <Text>plain</Text>,
  () => <Text style={TEXT_DIFF_STYLE} numberOfLines={2}>styled</Text>,
  () => <Text>{'a'}{'b'}</Text>,
  () => <Text>{1}</Text>,
  () => <Text allowFontScaling={false} ellipsizeMode="middle">flags</Text>,
  () => <Text style={{fontWeight: 700}}>weight</Text>,
  () => <Text style={[{color: 'red'}, null, {fontSize: 12}]}>style array</Text>,
  () => (
    <Text>
      <Text>nested</Text> tail
    </Text>
  ),
  () => <Text onPress={noop}>press</Text>,
  () => <Text accessibilityLabel="label">a11y</Text>,
  () => <Text testID="t1">testID</Text>,
  () => <Text numberOfLines={-1}>lines</Text>,
  () => <Text selectable>select</Text>,
  () => <Text style={{userSelect: 'none'}}>userSelect</Text>,
  () => <Text style={{verticalAlign: 'middle'}}>vertical</Text>,
  () => <Text>{null}</Text>,
  () => <Text>{undefined}</Text>,
  () => (
    <View style={{flex: 1}}>
      <Text>in view</Text>
    </View>
  ),
  () => <View aria-label="x" />,
  () => <View testID="v" onLayout={noop} />,
  () => <View id="vid" />,
  () => <View accessibilityState={{disabled: true}} />,
  () => <View style={[{margin: 1}, {padding: 2}]} />,
  () => (
    <Text>
      <View style={{width: 5}}>
        <Text>deep</Text>
      </View>
    </Text>
  ),
  () => <View pointerEvents="none" collapsable={false} nativeID="n" />,
  () => <Text id="tid">id</Text>,
  () => <Text nativeID="nid">nativeID</Text>,
  () => <Text role="heading">role</Text>,
  () => <Text>{'a'}{'b'}{'c'}{'d'}{'e'}</Text>,
  () => <View aria-hidden />,
  () => <View aria-hidden={false} aria-label="lbl" aria-labelledby="a, b" />,
  () => <View aria-busy aria-checked={false} aria-expanded aria-selected />,
  () => <View accessibilityState={{busy: true}} aria-disabled />,
  () => <View tabIndex={0} aria-modal aria-live="off" />,
  () => <View accessibilityValue={{now: 1, min: 0}} aria-valuemax={5} aria-valuetext="t" />,
  () => <View id="vid2" tabIndex={-1} style={{flex: 1}} />,
  () => (
    <View style={{flex: 1}}>
      <View>
        <Text>a</Text>
      </View>
      <Text>b</Text>
    </View>
  ),
  () => (
    <View>
      <Text>{'x'}{'y'}</Text>
      <Text numberOfLines={1} style={TEXT_DIFF_STYLE}>{`n${1}`}</Text>
    </View>
  ),
  () => (
    <View>
      <Text>
        outer <Text>inner</Text> tail
      </Text>
    </View>
  ),
  () => (
    <View accessibilityState={{selected: true}} testID="root">
      <View aria-hidden>
        <Text role="heading">h</Text>
      </View>
      <View id="x" tabIndex={0}>
        <Text>{7}</Text>
      </View>
    </View>
  ),
  () => (
    <View>
      {false && <View />}
      <View style={[{margin: 1}, null]}>
        <Text>cond</Text>
      </View>
      {null}
    </View>
  ),
  () => (
    <View>
      <Pressable onPress={noop} style={{padding: 2}}>
        <Text>press child</Text>
      </Pressable>
      <View>
        <Text>after hole</Text>
      </View>
    </View>
  ),
  () => (
    <View>
      <View onLayout={noop}>
        <Text>fn prop child</Text>
      </View>
      <Text>sibling</Text>
    </View>
  ),
  () => (
    <View>
      {[1, 2].map(n => (
        <Text key={n}>{n}</Text>
      ))}
      <View>
        <Text>list sibling</Text>
      </View>
    </View>
  ),
  () => (
    <View>
      <Late />
      <Text>after late</Text>
      <Late />
    </View>
  ),
  () => (
    <View style={{width: 5}}>
      <View style={{height: 2}}>
        <View style={{margin: 1}}>
          <Text>deep a</Text>
          <Text>deep b</Text>
        </View>
      </View>
    </View>
  ),
  () => (
    <View>
      <View onTouchStart={noop} testID="handler">
        <Text>handler</Text>
      </View>
      <Text>sibling</Text>
    </View>
  ),
  () => (
    <View>
      <View ref={DIFF_REFS[0] as never} testID="ref0">
        <Text>ref object</Text>
      </View>
    </View>
  ),
  () => (
    <View ref={DIFF_REFS[1] as never} testID="rootref">
      <View>
        <Text>root ref</Text>
      </View>
    </View>
  ),
  () => (
    <View>
      <View
        ref={(el: unknown) => {
          DIFF_CALLS.push(el ? 'set' : 'clear');
        }}
        onLayout={noop}
      />
      <Text>callback ref</Text>
    </View>
  ),
  () => (
    <View>
      <View onLayout={() => DIFF_CALLS.push('inner layout')} style={{height: 10}}>
        <Text>inner layout</Text>
      </View>
      <Text>after</Text>
    </View>
  ),
  () => (
    <View onLayout={() => DIFF_CALLS.push('root layout')} style={{height: 20}}>
      <View>
        <Text>root layout</Text>
      </View>
    </View>
  ),
  () => (
    <View>
      <PlainRow label="plain" />
      <PlainRow label="plain extra" extra />
    </View>
  ),
  () => (
    <View>
      <HookRow label="hook" />
      <PlainRow label="after hook" />
    </View>
  ),
  () => (
    <View>
      {['a', 'b', 'c'].map(l => (
        <PlainRow key={l} label={l} />
      ))}
    </View>
  ),
  () => (
    <View>
      <NullRow show />
      <NullRow show={false} />
      <ArrayRow />
      <KeyedChildRow />
    </View>
  ),
  () => (
    <View>
      <PlainRow label="nested" />
      <View>
        <PlainRow label="inner" extra />
      </View>
    </View>
  ),
];

/** Shapes for the W1 differential check: what the host config creates must not depend on the elisions. */
function TextDiff({only, to}: {only: number; to: number}) {
  return (
    <View testID="td-root">
      {TEXT_DIFF_CASES.slice(only, to).map((make, i) => React.cloneElement(make(), {key: only + i}))}
    </View>
  );
}

/** A big dashboard-like screen: a couple of thousand host nodes with inline and StyleSheet styles mixed. */
function Heavy() {
  const cards = Array.from({length: 60}, (_, i) => i);
  return (
    <View style={styles.heavy}>
      {cards.map(i => (
        <View key={i} style={[styles.card, {borderLeftColor: COLORS[i % COLORS.length], marginTop: i % 3}]}>
          <View style={styles.cardHead}>
            <RemoteImage url={`/img/card${i % 40}/`} size={128} style={styles.avatar} />
            <View style={styles.col}>
              <Text style={styles.title}>{`Card ${i}`}</Text>
              <Text style={styles.small}>{text(i, 3)}</Text>
            </View>
          </View>
          <View style={styles.cardBody}>
            {[0, 1, 2].map(k => (
              <View key={k} style={[styles.stat, {backgroundColor: COLORS[(i + k) % COLORS.length], opacity: 0.6 + k * 0.1}]}>
                <Text style={styles.statText}>{`${i * 11 + k}`}</Text>
                <View style={styles.bar}>
                  <View style={[styles.barFill, {width: 20 + ((i * 7 + k * 13) % 60)}]} />
                </View>
              </View>
            ))}
          </View>
          <Pressable onPress={noop} style={styles.button}>
            <Text style={styles.small}>Open</Text>
          </Pressable>
        </View>
      ))}
    </View>
  );
}

type Mode = 'idle' | 'legend' | 'flat' | 'burst' | 'heavy' | 'textdiff';

const w1On = () => (globalThis as {nativeFabricUIManager?: {loomSettings?: {jsElide?: boolean}}}).nativeFabricUIManager?.loomSettings?.jsElide === true;
const w1Suffix = () => (w1On() ? '-w1' : '');

const logW1 = logW1Stats;

const settle = (ms = 120) => new Promise<void>(r => setTimeout(r, ms));

export function CommitsScreen() {
  const [mode, setMode] = useState<Mode>('idle');
  const [tick, setTick] = useState(0);
  const [blocks, setBlocks] = useState(false);
  const [textDiffTo, setTextDiffTo] = useState(0);
  const legend = useRef<LegendListRef>(null);
  const flat = useRef<FlatList>(null);
  const modeRef = useRef<Mode>('idle');
  useScreenReady('commits', true);

  const show = useCallback(async (next: Mode) => {
    modeRef.current = next;
    setMode(next);
    await settle(700);
  }, []);

  useEffect(
    () =>
      registerController('commits', {
        /** Step-scrolls a list: each step jumps by `stepPx` and lets the recycling commits settle. */
        scroll: async (kind: 'legend' | 'flat', steps: number, stepPx: number, withBlocks?: boolean) => {
          setBlocks(!!withBlocks);
          await show(kind);
          phase()?.clear();
          for (let s = 1; s <= steps; s++) {
            phase()?.setStep(s);
            const offset = s * stepPx;
            if (kind === 'legend') {
              legend.current?.scrollToOffset({offset, animated: false});
            } else {
              flat.current?.scrollToOffset({offset, animated: false});
            }
            await settle();
          }
          takeCommitLines(`${kind}-scroll${withBlocks ? '-blocks' : ''}${w1Suffix()}`).forEach(line => log(line));
          logW1(`${kind}-scroll${w1Suffix()}`);
          await show('idle');
        },
        /** Updates a burst of rows: each step changes a couple of props and a style on every row. */
        burst: async (steps: number, hold?: boolean) => {
          await show('burst');
          phase()?.clear();
          for (let s = 1; s <= steps; s++) {
            phase()?.setStep(s);
            setTick(s);
            await settle();
          }
          takeCommitLines(`update-burst${w1Suffix()}`).forEach(line => log(line));
          logW1(`update-burst${w1Suffix()}`);
          if (!hold) {
            await show('idle');
          }
        },
        /** Mounts the shapes of the W1 differential check once; the host config dumps what it creates. */
        textdiff: async (from?: number, to?: number) => {
          // `from`/`to`: mount that range of shapes together once; no arguments: one shape at a time.
          const ranges = to === undefined ? TEXT_DIFF_CASES.map((_, i) => [i, i + 1]) : [[from ?? 0, to]];
          for (const [lo, hi] of ranges) {
            (globalThis as {__loomDumpHost?: boolean}).__loomDumpHost = true;
            log(`[hostdump] case ${lo}-${hi}`);
            setTick(lo);
            setTextDiffTo(hi);
            await show('textdiff');
            (globalThis as {__loomDumpHost?: boolean}).__loomDumpHost = false;
            log(`[hostdump] refs-mounted ${lo} ${JSON.stringify(DIFF_REFS.map(r => r.current != null))} calls ${JSON.stringify(DIFF_CALLS)}`);
            await show('idle');
            log(`[hostdump] refs-unmounted ${lo} ${JSON.stringify(DIFF_REFS.map(r => r.current != null))} calls ${JSON.stringify(DIFF_CALLS)}`);
            DIFF_CALLS.length = 0;
          }
          log('[hostdump] end');
        },
        /** Mounts the heavy screen from nothing, `times` times: the first is cold, the rest are warm. */
        heavy: async (times: number, withBlocks?: boolean) => {
          setBlocks(!!withBlocks);
          for (let t = 0; t < times; t++) {
            await show('idle');
            phase()?.clear();
            phase()?.setStep(t);
            modeRef.current = 'heavy';
            setMode('heavy');
            await settle(900);
            takeCommitLines(`${t === 0 ? 'heavy-cold' : 'heavy-warm'}${withBlocks ? '-blocks' : ''}${w1Suffix()}`).forEach(line => log(line));
            log(takeFiberLine(`${t === 0 ? 'heavy-cold' : 'heavy-warm'}${withBlocks ? '-blocks' : ''}${w1Suffix()}`));
            logW1(`${t === 0 ? 'heavy-cold' : 'heavy-warm'}${w1Suffix()}`);
          }
          await show('idle');
        },
      }),
    [show],
  );

  return (
    <Screen>
      {mode === 'legend' ? (
        <LegendList
          ref={legend}
          data={DATA}
          estimatedItemSize={ROW_HEIGHT}
          recycleItems
          keyExtractor={item => item.id}
          renderItem={({item}) => (blocks ? <RowAsBlock i={item.i} /> : <Row i={item.i} />)}
        />
      ) : null}
      {mode === 'flat' ? (
        <FlatList
          ref={flat}
          data={DATA}
          getItemLayout={(_, index) => ({length: ROW_HEIGHT, offset: ROW_HEIGHT * index, index})}
          keyExtractor={item => item.id}
          renderItem={({item}) => <Row i={item.i} />}
        />
      ) : null}
      {mode === 'textdiff' ? <TextDiff only={tick} to={textDiffTo} /> : null}
      {mode === 'burst' ? (
        <ScrollView>
          {DATA.slice(0, 100).map(item => (
            <Row key={item.id} i={item.i} tick={tick} />
          ))}
        </ScrollView>
      ) : null}
      {mode === 'heavy' ? (
        <ScrollView>
          {blocks ? <HeavyAsBlock /> : <Heavy />}
        </ScrollView>
      ) : null}
      <ReadyMark id="commits" />
    </Screen>
  );
}

