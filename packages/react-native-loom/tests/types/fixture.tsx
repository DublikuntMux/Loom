import {Text, View} from 'react-native';
import {
  Loom,
  LoomShell,
  LoomSnapshot,
  batch,
  computed,
  effect,
  isSignal,
  loomComponent,
  signal,
  untracked,
  useLoomComputed,
  useLoomEffect,
  useLoomMount,
  useLoomState,
  useLoomValue,
  type Computed,
  type ReadonlySignal,
  type Signal,
} from 'react-native-loom';
import * as alias from 'react-native/Libraries/Loom';

// Signals.
const count: Signal<number> = signal(0);
count.value = count.value + 1;
const double: Computed<number> = computed(() => count.value * 2);
const name = signal('loom');
const dispose: () => void = effect(() => {
  void double.value;
  return () => {};
});
dispose();
const sum: number = batch(() => count.peek() + 1);
const read: string = untracked(() => name.peek());
const unsubscribe: () => void = count.subscribe(next => {
  const n: number = next;
  void n;
});
unsubscribe();
const guarded: unknown = count;
if (isSignal(guarded)) {
  const maybe: ReadonlySignal<unknown> = guarded;
  void maybe;
}
void sum;
void read;

// Hooks.
function Counter() {
  const [opacity, setOpacity] = useLoomState(1);
  const [label, setLabel] = useLoomState('hello');
  const [items, setItems] = useLoomState<string[]>([], {native: false});
  const doubled = useLoomComputed(() => opacity.value * 2);
  useLoomEffect(() => {
    void label.value;
    return () => {};
  });
  useLoomMount(() => {
    setOpacity(previous => previous / 2);
    setLabel('bye');
    setItems(list => [...list, 'a']);
  });
  const plain: number = useLoomValue(doubled);
  const listValue: string[] = useLoomValue(items);
  void plain;
  void listValue;
  return (
    <View style={{opacity, backgroundColor: label}}>
      <Text style={{opacity: doubled}}>{label}</Text>
      <Text>{count}</Text>
      <LoomShell id="list" ready={plain > 0} style={{opacity}} color="#eee">
        <Text>{name}</Text>
      </LoomShell>
    </View>
  );
}

// loomComponent: props arrive as signals.
const Row = loomComponent<{title: string; opacity: number; onPress?: () => void}>(props$ => (
  <View style={{opacity: props$.opacity}}>
    <Text>{props$.title}</Text>
  </View>
));
const row = <Row title="a" opacity={1} />;
void row;

// Snapshots and settings.
LoomSnapshot.capture('home', {sensitive: false, maxAgeMs: 1000});
LoomSnapshot.disable('home');
const replayed: boolean = LoomSnapshot.isReplayed() || LoomSnapshot.isHydrating();
Loom.snapshot = replayed;
void Counter;
void alias.signal;

// Rejected: a signal of the wrong type is not a prop of that type.
// @ts-expect-error a string signal is not a number
const bad = <View style={{opacity: name}} />;
void bad;
// @ts-expect-error read-only signals have no setter
useLoomState(0)[0].value = 2;
