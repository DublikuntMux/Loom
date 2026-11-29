import {Text, View} from 'react-native';
import {
  Loom,
  LoomShell,
  LoomList,
  LoomDevOverlay,
  LoomDevtools,
  LoomSnapshot,
  batch,
  computed,
  createStore,
  isStore,
  snapshot,
  effect,
  isSignal,
  loomComponent,
  signal,
  untracked,
  useLoomComputed,
  useLoomEffect,
  useLoomMount,
  useLoomSignal,
  useLoomStore,
  type Computed,
  type Snapshot,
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

// Hooks. With `jsxImportSource: "react-native-loom"`, a View or Text takes a signal wherever it takes a value.
function Counter() {
  const opacity = useLoomSignal(1, {name: 'opacity', native: true});
  const label = useLoomSignal('hello');
  const items = useLoomSignal<string[]>([], {native: false});
  const pointer = useLoomSignal<'none' | 'auto'>('auto');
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
  const shown: boolean = doubled.value > 0; // a body read (the plugin re-renders on it)
  return (
    <View style={[{flex: 1}, {opacity, backgroundColor: label}]} pointerEvents={pointer}>
      <Text style={{opacity: doubled}} numberOfLines={1}>{label}</Text>
      <Text>{count}</Text>
      <Text>{count.value * 2}</Text>
      <LoomShell id="list" ready={shown} style={{opacity}} color="#eee">
        <Text>{name}</Text>
      </LoomShell>
      <View style={{transform: [{scale: opacity}]}} />
    </View>
  );
}

// Stores: plain objects with every field reactive.
const app = createStore({user: {name: 'Ann', age: 3}, todos: [] as {title: string; done: boolean}[]}, {name: 'app'});
app.user.name = 'Bo';
app.todos.push({title: 'a', done: false});
const firstDone: boolean | undefined = app.todos[0]?.done;
const frozen: Snapshot<typeof app.todos> = snapshot(app.todos);
const storeCheck: boolean = isStore(app.user);
void firstDone;
void storeCheck;
function Profile() {
  const local = useLoomStore(() => ({draft: ''}));
  local.draft = 'x';
  return <Text>{app.user.name}</Text>;
}
void Profile;
// @ts-expect-error a snapshot is read-only
frozen[0].done = true;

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
LoomSnapshot.clearAll();
LoomSnapshot.setVariant('dark');
LoomSnapshot.invalidate('logout');
const snapshotStatus = LoomSnapshot.status();
const snapshotRoutesCount: number = snapshotStatus ? snapshotStatus.routes.length + snapshotStatus.bundled : 0;
const replayed: boolean = LoomSnapshot.isReplayed() || LoomSnapshot.isHydrating();
Loom.snapshot = replayed;
void Counter;
void alias.signal;

// Rejected: a signal is an honest object, not its value.
// @ts-expect-error a number signal has no number methods
count.toFixed();
// @ts-expect-error a string signal is not a number
const bad = <View style={{opacity: name}} />;
void bad;
// @ts-expect-error a component that is not a View or Text gets the signal object, so its own prop types hold
const own = <Row title="a" opacity={count} />;
void own;
// @ts-expect-error a wrong value type is still an error
const wrong = <Text numberOfLines={name} />;
void wrong;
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

// LoomList.
type Post = {id: string; title: string};
function Feed({posts}: {posts: Post[]}) {
  return (
    <LoomList
      data={posts}
      keyExtractor={p => p.id}
      renderItem={({item, previous}) => <Text>{item.title + (previous ? '' : ' (first)')}</Text>}
      numColumns={2}
      maintainScrollAtEnd={{threshold: 0.2}}
      onItemsShown={keys => void keys.length}
    />
  );
}
void Feed;
