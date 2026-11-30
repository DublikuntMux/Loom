---
aside: false
---

# Signals: architecture

This page follows a Loom state change from your source code to a native view: what the compiler
emits, how the signal graph decides what to notify, and how a binding writes to a view without a
React render. It is for contributors. For the API, see [Loom state](/guide/signals/).

## The whole path in one example

```tsx
// What you write
function Cart() {
  const count = useLoomSignal(0);
  if (cart.items.length === 0) return <Text>Empty</Text>;
  return (
    <View style={{opacity: count.value > 0 ? 1 : 0.5}}>
      <Text>{cart.user.name}</Text>
      <Text>{count.value}</Text>
      <FlatList data={cart.items} renderItem={renderRow} />
    </View>
  );
}
```

```js
// What the compiler emits (production build)
function Cart() {
  const _loomTrack = _loomR.track();                         // 1. the body reads cart.items
  try {
    const count = useLoomSignal(0);
    if (cart.items.length === 0) return <Text>Empty</Text>;
    return (
      <View style={{opacity: _loomR.derive(() => (count.value > 0 ? 1 : 0.5))}}>  {/* 2. bound */}
        <Text>{_loomR.derive(() => cart.user.name)}</Text>  {/* 2. bound */}
        <Text>{count}</Text>                                 {/* 3. the signal itself */}
        <FlatList data={_loomR.snapshot(cart.items)} renderItem={renderRow} />  {/* 4. a copy */}
      </View>
    );
  } finally {
    _loomTrack.end();
  }
}
```

At run time:
1. **`track`** subscribes `Cart` to what its body read (`cart.items`). A change renders `Cart` again.
2. **`derive`** turns a view's expression into a computed value. The host config binds it, so a change
   updates the view's prop and renders nothing.
3. **A signal child** becomes a text view bound to the signal.
4. **`snapshot`** gives a library component an immutable copy whose identity changes when the list
   does.

| Piece | File |
|---|---|
| The signal graph: `signal`, `computed`, `effect`, `batch`, `derive`, render trackers | `LoomSignals.js` |
| Hooks, including `useLoomTrack` (what `__loom.track` is) | `LoomHooks.js` |
| Stores and snapshots | `LoomStore.js` |
| Bindings: host props and text resolved against signals | `LoomBind.js`, called from `LoomHostConfig.js` and `LoomJsxRuntime.js` |
| `loomComponent` | `LoomComponent.js` |
| The compiler's `reactive` feature | `babel/reactive.js` |
| The cross-file flow analysis and its index | `babel/flow.js`, `babel/flowIndex.js`, started by `integration/metro.js` |
| The native signal table | `LoomSignalTable.cpp`, driven by `LoomRenderer` through `LoomBindingJSI.cpp` |

Only the native signal table is C++; everything else is JavaScript. Bindings need the Loom JS
renderer, because its host config is where they attach.

## The signal graph

The graph has no React import. A write pushes "dirty" marks forward; values are pulled when read:

```js
const a = signal(1);
const b = computed(() => a.value * 2);   // lazy: computes on first read
effect(() => log(b.value));              // runs now, then when b changes

a.value = 2;
// 1. a's version moves; b is marked dirty, and the effect behind it is queued.
// 2. At the end of the outermost batch (a lone write is its own batch) the queue drains.
// 3. The effect reads b, which recomputes because it is dirty, then logs 4.
```

- **Each effect runs once per batch.** If one effect reads two computeds that both depend on `a`,
  they both recompute before it runs, and it runs once.
- **A write from an effect joins the next pass of the same drain.** More than 100 passes throws
  `effect loop`. The limit counts passes, not effects, so 200 bound views are one pass.
- **A computed that throws** stores the error and rethrows it on every read until a dependency
  changes.
- **The graph's state is module-level** (the active observer, the batch depth, the queue). The app
  and the renderer share one graph because both load the renderer's own `LoomSignals.js`.
- **Apps without signals pay one boolean check per element.** `signal()` sets a flag. Until it is
  set, `resolveProps` returns the props object it was given and the JSX runtime skips its scan of
  children.

## Render tracking

`__loom.track()` is `useLoomTrack`: a tracker node in the graph, connected to React through
`useSyncExternalStore`.

```js
function useLoomTrack() {
  const ref = useRef(null);
  if (ref.current === null) {
    const tracker = renderTracker();               // an effect-kind node that never runs code
    tracker.subscribe = notify => {
      tracker.notify = notify;                     // a dependency changed: tell React
      return () => stopTrack(tracker);             // unmount: drop every link
    };
    tracker.getVersion = () => tracker.version;
    tracker.end = () => endTrack(tracker);
    ref.current = tracker;
  }
  const tracker = ref.current;
  useSyncExternalStore(tracker.subscribe, tracker.getVersion);
  beginTrack(tracker);                             // unlink last render's reads, become the observer
  return tracker;
}
```

The real hook in `LoomHooks.js` also reports to DevTools and handles StrictMode's second mount.

- **Each render records its reads afresh.** `beginTrack` drops the previous render's links, so a
  branch that is no longer taken stops causing renders.
- **Only a real change re-renders.** Each link remembers the version of the source it saw, and the
  tracker notifies only when one of those versions moved. A computed that recomputes to the same
  value doesn't re-render.
- **Transitions stay consistent.** `useSyncExternalStore` checks the version before React commits,
  so a write during a concurrent render re-renders before anything shows.

## Bindings: from a prop to a view

<LoomDiagram name="signalbind" />

When the host config creates or updates a host instance, `resolveProps` replaces each signal in the
props with its current value and remembers where it was:

```js
// props React gave the host config
{style: [styles.box, {opacity: fadeSignal}], accessibilityLabel: labelSignal}

// what is written to native: the current values, in a shallow copy
{style: [styles.box, {opacity: 0.5}], accessibilityLabel: 'Cart'}

// instance.bindings: one record and one subscription per bound path
[{path: 'style[1].opacity', signal: fadeSignal}, {path: 'accessibilityLabel', signal: labelSignal}]
```

Signals are looked up in the top-level props, in a flat `style` object, and in each object layer of a
`style` array. On `commitUpdate`:
- **A path whose signal is unchanged** keeps its binding.
- **A path with a new signal** disposes the old binding and binds the new one.
- **A path that is no longer a signal** is disposed.

React's own tree always holds the resolved value of a bound path, so React's update diff never writes
a stale value over a binding.

A signal child is replaced one level up. The JSX runtime turns `<Text>{count}</Text>` into
`<Text><LoomSignalText signal={count} /></Text>`. That becomes an ordinary text view with one raw-text
child, on the reserved tag `nativeTag + 2`.

`derive(fn)` decides whether a bound expression needs a computed value at all. It runs `fn` once,
under a probe observer:

```js
function derive(fn) {
  const value = runUnderProbe(fn);       // what did fn read?
  if (probe.deps === null) {
    return value;                        // no Loom state: exactly what the JSX would have passed
  }
  return deriveComputed(fn);             // a computed, linked to its sources only once a binding takes it
}
```

So `option.value` on a plain object costs one probe run and no allocation. A computed made during a
render that React throws away is never linked, so it leaves nothing behind.

## A write, step by step

<LoomDiagram name="signalpaths" />

### The JavaScript binding (the default)

```js
count.value = 3;
// → the binding's subscription runs synchronously, inside the write
// → applyBound: new props with style.opacity changed, kept on the instance
// → writeUpdate(instance, oldProps, nextProps) into the shared commit buffer
// → one microtask per tick: loomCommit for each container (skipped if React's commit already flushed it)
// → native: a paint-only patch skips prepare and layout; a layout key relays out from that node
```

No component body runs, no element is created, and no fiber is visited. A text child writes one
`OP_TEXT` for its raw-text tag instead. That is the same operation a folded block uses for a text
slot, and the native text node re-measures as for any text change.

### The native binding (`native: true`)

A native binding applies when the signal was created with `{native: true}`, the key is one the view
config knows, and the value is one native can represent: a primitive, or an array or plain object
of them.

```js
const fade = useLoomSignal(1, {native: true});
// bind:  loomSignalBind(containerTag, nativeTag, 'opacity', fade.signalId); native owns the key now
fade.value = 0.4;
// write: queueNativeSet keeps the latest value per (container, signal); one loomSignalSet per tick
```

On the native side:
1. **`loomSignalSet` becomes a job on the renderer's worker,** ordered with commits.
   `LoomRenderer::setSignals` stores the value and builds one `{key: value}` patch per bound tag.
2. **The patches go to `tryCommitPaintOnlyProps`.** There is no prepare, no layout and no diff, and the
   merged props go straight to the UI thread.
3. **If that isn't possible, it falls back to a normal commit.** That happens when the node is gone or
   the patch isn't paint-only; the renderer uses `patchProps` and a normal `commit`.

If JS later writes a value native can't take, the binding becomes a JavaScript one, and React's tree
owns the key again from that write.

| Level | Coalescing |
|---|---|
| Signal graph | One notification per outermost `batch` |
| JS commit | One `loomCommit` per container per microtask, none if React already flushed |
| Native sets | One `loomSignalSet` per (container, signal) per microtask, however many views are bound |
| Worker | Each set is a job in the surface's queue, in order with commits |

## Stores

`createStore(object)` makes the object reactive in place: each key becomes a getter and a setter on
the object itself. Nested plain objects and arrays get the same treatment. Here is a field, trimmed
from `defineField` in `LoomStore.js`:

```js
Object.defineProperty(target, key, {
  enumerable: true,
  get() {
    if (isTracking()) {
      state.signal ??= signal(state.value);   // a field's signal exists only once something tracks it
      state.signal.value;                      // link the reader
    }
    return state.value;
  },
  set(next) {
    const value = adopt(next);                 // a plain object or array becomes reactive too
    if (Object.is(value, state.value)) return;
    state.value = value;
    if (state.signal !== null) state.signal.value = value;
  },
});
```

- **A read nothing tracks** (a handler, an effect cleanup) is one getter call and allocates nothing.
- **Shape changes go through explicit calls.** A getter can't see a new key or a deleted one, so
  those go through `setKey` and `deleteKey`. The array methods (`push`, `splice`, ...) are
  non-enumerable methods on each store array, and each runs inside one batch.
- **A shape change notifies the readers above it.** Each object knows the fields that hold it (its
  holders), and `notify` bumps those fields' signals without changing their values. So
  `Object.keys(app.tags)` in a render stays current.
- **Development builds hand out a proxy** around the same object. It forwards everything, and warns
  once per place about a new key assigned directly, an index or `length` write, and `delete`.
  Release builds hand out the object itself.

`snapshot(part)` returns an immutable copy that shares unchanged parts:

```js
const a = snapshot(cart.items);
cart.items[3].qty++;
const b = snapshot(cart.items);
a === b;          // false: the list changed
a[0] === b[0];    // true: item 0 didn't, so a memoized row skips it
a[3] === b[3];    // false
```

Snapshotting marks the parts it copied as versioned. A write to a versioned part bumps its version
and those of its holders, up to the part that was snapshotted. Parts never snapshotted keep the
plain write path above. A copy is cached while its version is unchanged.

## How the compiler knows what holds Loom state

`babel/reactive.js` rewrites reads of values that hold Loom state, and `babel/flow.js` works out
which those are across the whole app. Take three files:

```tsx
// state.js
export const app = createStore({user: {name: 'Ann'}});

// Profile.js
import {app} from './state';
export const Profile = () => <Avatar user={app.user} />;

// Avatar.js (never imports Loom)
export function Avatar({user}) {
  const initials = user.name.slice(0, 2);
  return <Text>{initials}</Text>;
}
```

Each file gets a JSON summary of what flows in and out of it. The summary of `Profile.js`, with
paths shortened:

```json
{
  "locals":  {"app": ["ext", "state.js", "app"], "Avatar": ["ext", "Avatar.js", "Avatar"]},
  "exports": {"Profile": ["local", "Profile.js", "Profile"]},
  "fns":     {"Profile": {"kind": "component", "reads": [["ext", "state.js", "app"]], "calls": [], "returns": ["no"]}},
  "sites":   [[["ext", "Avatar.js", "Avatar"], {"user": ["ext", "state.js", "app"]}]]
}
```

And that of `Avatar.js`, whose render reads its own `user` prop:

```json
{"fns": {"Avatar": {"kind": "component", "reads": [["prop", "Avatar.js", "Avatar", "user"]]}}}
```

The solver joins these summaries:
1. **Each site feeds what it passes.** The site in `Profile.js` passes `app` (Loom) to `Avatar`'s
   `user` prop.
2. **Each prop, hook parameter and context is joined** over every site that feeds it, until nothing
   changes. The values are `no`, `doubt` (maybe) and `loom`.
3. **A component whose render reads a `doubt` or `loom` value is tracked,** so `Avatar` gets
   `__loom.track()`.
4. **A component used as a value** (in an object of screens, or as a prop) has callers the solver
   can't see. It escapes: its props are at least `doubt`.

The references in a summary say where a value comes from:

| Ref | Means |
|---|---|
| `loom` | Made by Loom: `signal`, `createStore`, a Loom hook |
| `local`, `ext` | A binding in this file, an export of another |
| `prop`, `hparam`, `param` | A component's prop, a hook's parameter, a helper's parameter (bound per call) |
| `ctx` | What `useContext` returns, joined over the context's providers |
| `call` | What a function returns |
| `pkg` | A function in `node_modules`: `doubt` when given Loom state, plain otherwise |
| `join` | Any of several |

### The index under Metro

`withLoom` (`integration/metro.js`) builds the index in Metro's main process before any transform
runs:

```text
node_modules/.cache/react-native-loom/flow/
  index.json      every file's summary, keyed by path, with its mtime and size
  updates/        summaries written by transform workers for files edited while Metro runs
```

- **A start re-parses only the files that changed since the last one.** The rest come from
  `index.json`, so a warm start reads summaries and parses nothing.
- **The index's hash is part of Metro's `cacheVersion`.** It covers the joined values, what each file
  exports, and what exported functions read and return. So a change to how state flows between files
  recompiles every module in the next Metro start.
- **Each worker solves its own file on top of the index.** It adds the file's fresh sites and holds
  the rest. When an edit raises a value that another file was compiled against, the worker warns
  that Metro needs a restart.
- **Without Metro** (Jest, another bundler) there is no index. The file's own flows are solved, and
  imported files are summarised the first time they are needed.

`listBind` runs after `reactive` and reads its output back: `derive(() => expr)` as `expr` and
`read(x)` as `x.value`. That is how a row's bindings still become native programs
([Inside a LoomList row](/guide/signals/compiler#inside-a-loomlist-row)).

In development builds, `__loom.report(file, entries)` sends every rewrite to the DevTools Compiler
tab. It also tells the runtime which components were compiled, which is what the LogBox error for an
untracked read uses to explain why a read was missed.

## `loomComponent`

```js
const Row = loomComponent(function Row(props$) { /* runs once */ });
// <Row title="a" />  →  memo(Wrapper)
//   Wrapper keeps one signal per prop key, writes the new values in one batch on each render,
//   and returns <Inner fn={fn} props$={signals} /> with the same props every time.
//   Inner is memoized too, so React bails out before running fn again.
```

The elements `fn` returned on its first run stay in place, and their bindings do the updating.

## Lifetime

| Event | What happens |
|---|---|
| `removeChild`, `removeChildFromContainer`, `detachDeletedInstance` | `disposeBindings` on the instance |
| `disposeBindings` | Subscriptions disposed. A native binding sends one `loomSignalUnbind(containerTag, nativeTag)` |
| A node deleted in the renderer | `LoomRenderer` unbinds the tag in the signal table, even if JS never did |
| A signal with no bindings left | The table drops its value. The JS signal is collected when nothing references it |
| A component unmounts | Its tracker unlinks every read (`stopTrack`), and `useLoomEffect` disposes its effect |

A subscription holds its instance, and the signal holds the subscription. So every removal path has
to dispose, or a long-lived signal would keep deleted views alive.

## Tests

| Suite | Covers |
|---|---|
| `LoomSignals-test.js` | The graph: diamonds, batching, lazy computeds, disposal, cleanup order, equal writes, `untracked`, a throwing effect, 200 subscribers in one pass, the effect loop |
| `LoomHooks-test.js` | Render tracking (only what the last render read), equal computeds, tracked hooks, unmount, StrictMode, stores, effects, the LogBox errors |
| `LoomReactive-test.jsx` | End to end through the plugin and the renderer, folded and not: bindings with no render, body reads, store fields, a store passed in props |
| `tests/babel-reactive.test.js` | What the compiler rewrites and leaves, the flow analysis across files (barrels, namespaces, aliases, context, hooks, escapes), the index |
| `LoomBind-test.js` | Props, style and style-array bindings, text as one `OP_TEXT`, instances not yet placed, disposal, 200 native bindings coalesced to one set |
| `LoomComponent-test.js` | The body runs once, a hook inside re-renders it, props dropped and added later |
| `LoomRendererTest.cpp` | The native signal table: bind, set, coalescing, rebind; paint keys; the fallback to a commit; unbind |

The JS-to-native boundary (the real `loomSignalSet`) is covered on devices by the bench app's
Signals screen, not by an automated test.
