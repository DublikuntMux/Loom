import {Text, View} from 'react-native';
import {
  Loom,
  LoomShell,
  LoomDevOverlay,
  LoomDevtools,
  LoomSnapshot,
  batch,
  bind,
  computed,
  effect,
  isSignal,
  loomComponent,
  signal,
  untracked,
  useLoomComputed,
  useLoomEffect,
  useLoomMount,
  useLoomSignal,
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
  const opacity = useLoomSignal(1, {name: 'opacity', native: true});
  const label = useLoomSignal('hello');
  const items = useLoomSignal<string[]>([], {native: false});
  const doubled = useLoomComputed(() => opacity.value * 2);
  useLoomEffect(() => {
    void label.value;
    return () => {};
  });
  useLoomMount(() => {
    opacity.value = opacity.peek() / 2;
    label.value = 'bye';
    items.value = [...items.peek(), 'a'];
  });
  const plain: number = useLoomValue(doubled);
  const listValue: string[] = useLoomValue(items);
  void plain;
  void listValue;
  return (
    <View style={{opacity: bind(opacity), backgroundColor: bind(label)}}>
      <Text style={{opacity: bind(doubled)}}>{label}</Text>
      <Text>{count}</Text>
      <LoomShell id="list" ready={plain > 0} style={{opacity: bind(opacity)}} color="#eee">
        <Text>{name}</Text>
      </LoomShell>
      <View style={{transform: [{scale: bind(opacity)}]}} />
    </View>
  );
}

// loomComponent: props arrive as signals.
const Row = loomComponent<{title: string; opacity: number; onPress?: () => void}>(props$ => (
  <View style={{opacity: bind(props$.opacity)}}>
    <Text>{props$.title}</Text>
  </View>
));
const row = <Row title="a" opacity={1} />;
void row;

// Snapshots and settings.
LoomSnapshot.capture('home', {sensitive: false, maxAgeMs: 1000});
LoomSnapshot.disable('home');
LoomSnapshot.clearAll();
LoomSnapshot.setVariant('dark');
LoomSnapshot.invalidate('logout');
const snapshotStatus = LoomSnapshot.status();
const snapshotRoutes: number = snapshotStatus ? snapshotStatus.routes.length + snapshotStatus.bundled : 0;
const replayed: boolean = LoomSnapshot.isReplayed() || LoomSnapshot.isHydrating();
Loom.snapshot = replayed;
void Counter;
void alias.signal;

// Rejected: a signal is an honest object, not its value.
// @ts-expect-error a number signal has no number methods
count.toFixed();
// @ts-expect-error a string signal is not a number, even bound
const bad = <View style={{opacity: bind(name)}} />;
void bad;
// @ts-expect-error a prop takes the value or `bind(signal)`; a bare signal is not a number
const bare = <View style={{opacity: count}} />;
void bare;
// @ts-expect-error read-only signals have no setter
double.value = 2;
// @ts-expect-error an object signal is not a text child
const objectChild = <Text>{signal({a: 1})}</Text>;
void objectChild;

// Devtools.
function Devtools() {
  const events: number = LoomDevtools?.getEvents().length ?? 0;
  void events;
  return <LoomDevOverlay bottom={40} />;
}
void Devtools;
