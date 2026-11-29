---
aside: false
---

# Signals: architecture

How a signal write reaches a native view without a React render. For the API and usage see
[Signals](/guide/signals/).

## Pieces

| Piece                                                                   | Where                                                                                | Language       |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------- |
| Signal graph: `signal`, `computed`, `effect`, `batch`, `untracked`      | `Libraries/Renderer/loom/LoomSignals.js`                                             | JS             |
| Hooks: `useLoomSignal`, `useLoomStore`, `useLoomTrack` (compiler only), ... | `LoomHooks.js`                                                                   | JS             |
| Stores: `createStore`, `snapshot`                                       | `LoomStore.js`                                                                       | JS             |
| `loomComponent`                                                         | `LoomComponent.js`                                                                   | JS             |
| Host bindings: resolving props, subscriptions, text signals             | `LoomBind.js`, with hooks in `LoomJsxRuntime.js` and `LoomHostConfig.js`             | JS             |
| Public entry                                                            | `Libraries/Loom/index.js`                                                            | JS             |
| Babel plugin                                                            | `babel/index.js` (`react-native-loom/babel`), features `reactive`, `listBind`, `fold`, `signals` | JS, build time |
| Native signal table                                                     | `ReactCommon/react/renderer/loom/core/LoomSignalTable.{h,cpp}`                       | C++            |
| `bindSignal`, `unbindSignals`, `setSignals`                             | `LoomRenderer`                                                                       | C++            |
| `loomSignalBind`, `loomSignalUnbind`, `loomSignalSet`, `loomSignalKeys` | `binding/LoomBindingJSI.cpp`                                                         | C++            |

Everything except the table and its three JSI functions is JavaScript. The Loom JS renderer
(`jsRenderer: 'loom'`) is required; its host config is where the bindings attach.

## The signal graph

The graph has no React import. It is a push-dirty, pull-value design:

- A write bumps the source's version and marks every observer dirty. Dirtiness passes through
  computed values to the effects behind them; only effects are queued.
- The queue drains once, at the outermost `batch` exit (a write outside a batch is its own batch).
  A computed value recomputes the first time it is read while dirty, so an effect that reads a
  diamond of computeds runs once and sees every new value.
- A write inside an effect joins the next pass of the same loop. More than 100 passes throws
  `effect loop`. The limit counts passes, not effects: 200 bound views are one pass.
- A computed that throws stores the error and rethrows it on every read until a dependency changes.
- `useLoomSignal` returns the signal itself; a computed value is a read-only signal over its own node. Bindings treat both the same way.

The graph's global state (active observer, batch depth, queue) is module-level, so an app and the
renderer share one graph because both load the renderer's own `LoomSignals`.

`signal()` sets a flag. Until the first signal exists, `resolveProps` returns the same props object
and the JSX runtime skips its child scan, so apps that never use signals pay one boolean check
per element.

## Reads the compiler rewrites

`babel/reactive.js` runs first of the plugin's features, so `listBind` and `fold` see its output. It
compiles a file only when the file imports `react-native-loom` (or its alias path), or imports a signal
or a store from a relative module (found by parsing that module, cached by mtime).

- **Host reads.** In a prop, a style leaf or a text child of `View`, `Text` (react-native) or
  `LoomShell`, an expression that reads `.value` or a member of a known store is rewritten. `x.value`
  becomes `x` when `x` is a binding the plugin can see holds a signal, else `__loom.read(x)` (the
  signal, or plain `.value`). Any other expression becomes `__loom.derive(() => expr, meta)`.
- **`derive`.** It runs the expression under a shared probe observer. With no signal read it returns
  the plain value and allocates nothing. Otherwise it returns a computed node marked `derived`,
  unlinked from its sources until a binding registers it (`register` computes and links it). When its
  last subscriber leaves, `removeSub` unlinks it again, so a discarded render leaves nothing linked.
- **Render tracking.** A component or `use*` hook whose body still reads `.value`, a known store, or a
  member of a param or a `useContext` value gets `const t = __loom.track(name, place)` and a
  `try/finally` calling `t.end()`. `useLoomTrack` is one `useReducer` slot whose state holds the tracker
  record (an effect-kind node with `isTracker`) and whose dispatch is the re-render. It has no effect and
  no closure per component. `beginTrack` unlinks the previous render's deps and makes the tracker the
  active observer, and `endTrack` restores the previous one. Links record the source version they saw (a
  computed's, after it computed), and `runTracker` acts only if some dep's version moved, so a computed
  recomputed to an equal value doesn't render. When it acts, it unlinks the tracker before dispatching:
  the render relinks what it reads, and an unmounted component (it has no cleanup effect) is dropped by
  that one notification. The trade against `useSyncExternalStore`: no tearing protection in concurrent
  renders, and no subscribe effect on mount. Measured cost per component:
  `apps/loom-bench-app/bench/results/trackcost-infinix-2026-11-30.jsonl`.
- **Library props.** A store part passed to a component imported from a package becomes
  `__loom.snapshot(part)`.
- **Report.** Development builds append `__loom.report(file, entries)`, which feeds the DevTools
  Compiler tab (`reactive:compiled` events).

`listBind` reads `derive(() => expr)` as `expr` and `read(x)` as `x.value` when it translates a row's
host bindings into native programs (`reactiveRead`), and walks through a derive arrow when it
classifies a reference.

## Stores

`LoomStore.js`. `createStore` makes the given plain object reactive in place: `makeReactive` defines
a non-enumerable `META` (the object's `Meta`) and turns each own key into an own, enumerable accessor
(`defineField`) whose state (`{value, signal}`) lives on `meta.fields`. Nested plain objects and arrays
are adopted the same way. A getter links the field's signal (made on the first tracked read) when
`isTracking()`, and returns the value. A setter adopts the new value and writes the signal.

A change of shape can't be seen by a getter, so it goes through explicit calls: `setKey` (a new key,
or an array element) and `deleteKey`, plus the array mutators, which are defined as non-enumerable own
methods of each store array and run the original inside one batch. Each object or array records its
holders (the field states, or the array, that hold it). A change of shape calls `notify` on the
holders' field signals, so a reader pays one link per level for both the value and the shape. `notify`
(in `LoomSignals.js`) bumps a source's version and marks its observers without changing its value.

In development, the object code receives is a proxy (`devHandler`) around the same object. It forwards
every read and write, so behavior matches release, and warns once per place about an assignment of a
new key, an index or `length` write, and `delete`. Release builds return the object itself.

`snapshot` marks the parts it copies as versioned. A write to a versioned part bumps its version and
those of its holders up to the snapshotted part (`changed`, an epoch stamp skips repeats). Other parts
keep the plain write path. `copyOf` reads the stored values (no getters, no subscriptions), returns the
cached copy while the version is unchanged, and copies children by their own versions, so unchanged
parts keep their identity. A tracked `snapshot()` subscribes to the part's version signal.

## Binding a signal to a host view

<LoomDiagram name="signalbind" />

Binding happens when the host config creates or updates a host instance:

1. `createInstance` calls `resolveProps(instance, props)` before the create operation is written.
   For each top-level prop, each value of a flat `style` object, and each value of an object layer
   in a `style` array, a signal is replaced by its current value (`peek()`, unwrapping a signal of a
   signal). The result is a shallow copy; with nothing bound the original object is returned.
2. Each bound path (`opacity`, `style.opacity`, `style[1].opacity`) gets one binding record and one
   `signal.subscribe` effect that calls `applyBound` on change. Bindings are kept on `instance.bindings`.
3. `commitUpdate` resolves the new props the same way. A path whose signal is unchanged keeps its
   binding; a changed signal disposes the old one; a path that is no longer a signal is disposed.
   The tree keeps the resolved value of every bound path, so React's own update diff never writes a
   stale value over a binding (single ownership).

A signal child is handled one level up. When any signal exists, the JSX runtime scans
`props.children` of each element and replaces a signal with a `LoomSignalText` element. The host
config creates it as an ordinary text view (`RCTText`, or `RCTVirtualText` inside a text) with one
raw-text child on the reserved tag `nativeTag + 2`.

## A write, step by step

<LoomDiagram name="signalpaths" />

**JS binding (default).** The subscription runs synchronously inside the write, on the JS thread.

1. `applyBound` builds new props with the one path changed and stores them on the instance.
2. If the instance has not been created natively yet, it stops: creating it writes the current props.
3. Otherwise it appends `writeUpdate(instance, oldProps, nextProps)` to the shared commit buffer and
   schedules a microtask.
4. The microtask calls `commit` once per container, and skips it when React's own commit already
   flushed the buffer. Many writes in a tick become one `loomCommit`.
5. The renderer applies a props patch. A paint-only patch (`tryCommitPaintOnlyProps`) skips prepare
   and layout; a layout key relays out from that node.

There is no React render in this path: no component body runs, no element is created, no fiber is
visited.

**Text.** `writeBoundText` appends one `OP_TEXT` for `nativeTag + 2`, the same operation a block's
text slot uses, and schedules the same microtask commit. The native text node re-measures as for
any text change.

**Native binding (`native: true`).** For a signal created with `{native: true}`, a key the view config knows, and a value native can represent (a primitive, or an array or plain object of them):

1. At bind time `loomSignalBind(containerTag, nativeTag, key, signalId)` registers the path. The tree keeps
   the value the view was created with; native owns the key from then on.
2. A write calls `queueNativeSet`, which records the latest value per (container, signalId) and
   sends one `loomSignalSet(containerTag, signalId, value)` per tick. Colors are encoded as the
   processed integer, as in the commit buffer.
3. `loomSignalSet` becomes a job on the renderer's worker, ordered with commits, because the table
   is renderer state. On that thread `LoomRenderer::setSignals` stores the value and takes the
   pending patches: one `{key: value}` object per bound tag, last write wins per (tag, key).
4. The patches go to `tryCommitPaintOnlyProps`: no prepare, no layout, no diff; the merged props
   go to `applyBatch` for the UI thread. If a node is gone or the patch is not paint-only right
   now, the renderer falls back to `patchProps` and a normal `commit`.
5. If JS later writes a value native cannot take, the binding is marked non-native and the tree owns
   the key again from that write.

The native path skips the JS-to-native commit and the JS-side buffer write. The commit and layout
passes are skipped by the paint-only path in both modes; the JS binding already produces a
paint-only update for these keys.

### Batching and ordering

| Level        | Rule                                                                                    |
| ------------ | --------------------------------------------------------------------------------------- |
| Signal graph | One notification per outermost `batch`                                                  |
| JS commit    | One `loomCommit` per container per microtask, no-op if React flushed                    |
| Native sets  | One `loomSignalSet` per (container, signal) per microtask, however many views are bound |
| Worker       | The set is a job in the surface's queue, in order with commits                          |

## Lifetime and unbinding

| Event                                     | What happens                                                                                                               |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `removeChild`, `removeChildFromContainer` | `disposeBindings(child)`                                                                                                   |
| `detachDeletedInstance`                   | `disposeBindings(instance)`; React calls it for each host instance in a deleted subtree                                    |
| `disposeBindings`                         | Subscriptions disposed; if the instance had a native binding, one `loomSignalUnbind(containerTag, nativeTag)`              |
| A node deleted in the renderer            | `LoomRenderer` calls `signalTable_.unbindTag(tag)`, so the table holds nothing for a deleted node even if JS never unbound |
| A signal with no bindings left            | The table drops its stored value; the JS signal itself is garbage collected when unreferenced                              |
| `useLoomEffect`                           | Effect disposed on unmount; recreated by StrictMode's second mount                                                         |

A subscription holds the instance in its closure and the signal holds the subscription, so a
signal that outlives a view would keep it alive until the view's bindings are disposed. That is why
every removal path disposes.

## `loomComponent`

`Wrapper` is `memo`ized and keeps one signal per prop key in a ref. Each render of `Wrapper` writes
the values in one `batch` and returns `<Inner fn props$ />` with the same props every time. `Inner`
is also memoized, so React bails out before running `fn`. The element tree `fn` returned on first
run stays in place, and its bindings do the updating.

## The Babel plugin

A build-time transform with no runtime semantics for signals. The `signals` feature of
`react-native-loom/babel` names each `const x = useLoomSignal(...)` and `useLoomComputed(...)` after
its variable and adds its source file and line in development builds (an options object the author
wrote is left alone). The `fold` feature reads the same hooks to mark a signal slot in a folded
block. There is no source rewrite of `useState`.

## Snapshots

The first-screen snapshot digest (`LoomSnapshot.js`) hashes props as the JS host holds them.
A signal value is replaced by `peek()` before hashing, and the replay-safety check does the same, so
a signal prop and its plain value give the same record.

## Tests

| Suite                                                              | Covers                                                                                                                                                                                                                   |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `LoomSignals-test.js`                                              | Diamond runs the effect once, batching, lazy computed, dispose, cleanup order, equal write, `untracked`, read-only view, an effect that throws, 200 subscribers in one pass, effect loop                                 |
| `LoomHooks-test.js`                                                | Display-only read does not re-render, a tracked body re-renders only on what its last render read, computed-equal writes don't render, tracked hooks, unmount unlinks, stores (fields, arrays, keys, snapshots, `useLoomStore`), effects, StrictMode |
| `LoomReactive-test.jsx`                                            | End to end through the plugin and the renderer, folded and unfolded: JSX reads update views with no render, body reads render, store fields bind, a store passed in props renders the child only |
| `tests/babel-reactive.test.js`                                     | What the `reactive` feature rewrites and leaves, file qualification (relative imports, alias path), the dev report |
| `LoomBind-test.js`                                                 | Same props object when nothing is bound, prop, flat style and style-array bindings, text as one `OP_TEXT`, not-yet-placed instances, dispose on unmount, 200 native bindings coalesced to one set, native color encoding |
| `LoomComponent-test.js`                                            | Body runs once however often the parent renders, a hook inside re-renders it, dropped and late props                                                                                                                     |
| `LoomRendererTest.cpp` (`LoomSignalTableTest`, `LoomRendererTest`) | Table bind, set, coalesce, idempotent rebind; paint keys match the paint-only whitelist; a set reaches the view paint-only; a non-paint key falls back to a commit; unbind stops updates                                 |

These are unit tests of each side. The JS-to-native boundary (the real `loomSignalSet`) is covered
on devices by the bench app's Signals screen, not by an automated differential test.

## Related

- [JS renderer architecture](/architecture/js-renderer)
- [Snapshots architecture](/architecture/snapshots)
