---
aside: false
---

# Signals: architecture

How a signal write reaches a native view without a React render. For the API and usage see
[Signals](/guide/signals).

## Pieces

| Piece | Where | Language |
|---|---|---|
| Signal graph: `signal`, `computed`, `effect`, `batch`, `untracked` | `Libraries/Renderer/loom/LoomSignals.js` | JS |
| Hooks: `useLoomState`, `useLoomValue`, ... | `LoomHooks.js` | JS |
| `loomComponent` | `LoomComponent.js` | JS |
| Host bindings: resolving props, subscriptions, text signals | `LoomBind.js`, with hooks in `LoomJsxRuntime.js` and `LoomHostConfig.js` | JS |
| Public entry | `Libraries/Loom/index.js` | JS |
| Babel plugin | `babel-plugin-loom-signals/index.js` | JS, build time |
| Native signal table | `ReactCommon/react/renderer/loom/core/LoomSignalTable.{h,cpp}` | C++ |
| `bindSignal`, `unbindSignals`, `setSignals` | `LoomRenderer` | C++ |
| `loomSignalBind`, `loomSignalUnbind`, `loomSignalSet`, `loomSignalKeys` | `binding/LoomBindingJSI.cpp` | C++ |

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
- `useLoomState` returns a read-only view over the same node as its writable signal. Bindings treat
  both the same way.

The graph's global state (active observer, batch depth, queue) is module-level, so an app and the
renderer share one graph because both load the renderer's own `LoomSignals`.

`signal()` sets a flag. Until the first signal exists, `resolveProps` returns the same props object
and the JSX runtime skips its child scan, so apps that never use signals pay one boolean check
per element.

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

**Native binding (`native: true`).** For a signal created with `{native: true}`, a key in the
paint-key list, and a number or color value:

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

| Level | Rule |
|---|---|
| Signal graph | One notification per outermost `batch` |
| JS commit | One `loomCommit` per container per microtask, no-op if React flushed |
| Native sets | One `loomSignalSet` per (container, signal) per microtask, however many views are bound |
| Worker | The set is a job in the surface's queue, in order with commits |

## Lifetime and unbinding

| Event | What happens |
|---|---|
| `removeChild`, `removeChildFromContainer` | `disposeBindings(child)` |
| `detachDeletedInstance` | `disposeBindings(instance)`; React calls it for each host instance in a deleted subtree |
| `disposeBindings` | Subscriptions disposed; if the instance had a native binding, one `loomSignalUnbind(containerTag, nativeTag)` |
| A node deleted in the renderer | `LoomRenderer` calls `signalTable_.unbindTag(tag)`, so the table holds nothing for a deleted node even if JS never unbound |
| A signal with no bindings left | The table drops its stored value; the JS signal itself is garbage collected when unreferenced |
| `useLoomEffect` | Effect disposed on unmount; recreated by StrictMode's second mount |

A subscription holds the instance in its closure and the signal holds the subscription, so a
signal that outlives a view would keep it alive until the view's bindings are disposed. That is why
every removal path disposes.

## `loomComponent`

`Wrapper` is `memo`ized and keeps one signal per prop key in a ref. Each render of `Wrapper` writes
the values in one `batch` and returns `<Inner fn props$ />` with the same props every time. `Inner`
is also memoized, so React bails out before running `fn`. The element tree `fn` returned on first
run stays in place, and its bindings do the updating.

## The Babel plugin

A build-time transform with no runtime. In a file with `"use loom"` it rewrites
`useState` to `useLoomState` for each destructured pair, and classifies each read of the state
variable by position: binding position, nested function (`peek()`), or body (`x$` from a hoisted
`useLoomValue`). A shape it cannot classify keeps `useState`. See [Signals](/guide/signals#the-babel-plugin)
for the table.

## Snapshots

The first-screen snapshot digest (`LoomSnapshot.js`) hashes props as the JS host holds them.
A signal value is replaced by `peek()` before hashing, and the replay-safety check does the same, so
a signal prop and its plain value give the same record.

## Tests

| Suite | Covers |
|---|---|
| `LoomSignals-test.js` | Diamond runs the effect once, batching, lazy computed, dispose, cleanup order, equal write, `untracked`, read-only view, an effect that throws, 200 subscribers in one pass, effect loop |
| `LoomHooks-test.js` | Display-only read does not re-render, `useLoomValue` does, effect re-run and cleanup, StrictMode, one signal for the component's life, `native` forwarded |
| `LoomBind-test.js` | Same props object when nothing is bound, prop, flat style and style-array bindings, text as one `OP_TEXT`, not-yet-placed instances, dispose on unmount, 200 native bindings coalesced to one set, native color encoding |
| `LoomComponent-test.js` | Body runs once however often the parent renders, a hook inside re-renders it, dropped and late props |
| `tests/babel-plugin-loom-signals.test.js` | Each read position and each bail-out shape, import handling |
| `LoomRendererTest.cpp` (`LoomSignalTableTest`, `LoomRendererTest`) | Table bind, set, coalesce, idempotent rebind; paint keys match the paint-only whitelist; a set reaches the view paint-only; a non-paint key falls back to a commit; unbind stops updates |

These are unit tests of each side. The JS-to-native boundary (the real `loomSignalSet`) is covered
on devices by the bench app's Signals screen, not by an automated differential test.

## Not yet

The deferred plan (native sources such as scroll or keyboard, native computed expressions,
targeted relayout for layout keys, signal-bound list rows) is not built. The table's only keys
are `opacity` and `backgroundColor`.

## Related

- [JS renderer architecture](/architecture/js-renderer)
- [Snapshots architecture](/architecture/snapshots)
