---
aside: false
---

# The JS renderer

The Loom JS renderer (`loom-js`) is a replacement for React Native's `ReactFabric`. React's
reconciler (`react-reconciler`) drives a small host config of Loom's own. The host config keeps
plain JavaScript objects while React renders, writes each commit into numeric buffers, and sends
them to native in one call, `loomCommit`. For how to turn it on and what changes for apps, see the
[guide](/guide/js-renderer/).

<LoomDiagram name="jsrflow" />

Source: `packages/react-native-loom/src/Libraries/Renderer/loom/` (JavaScript) and
`src/ReactCommon/react/renderer/loom/binding/` (`LoomCommitFormat.h`, `LoomCommitReader.cpp`,
`LoomCommitApply.cpp`, `LoomBindingLoomCommit.cpp`).

## Principles

- **One crossing per commit.** No native call per node, during render or commit.
- **Work runs where it is cheapest.** JavaScript has both prop objects, so it decides what
  changed. C++ has typed values, so it merges and diffs styles.
- **JavaScript allocates nothing per update** beyond what React allocates: no payload object, no
  flattened style, no clone.
- **Only what exists is on this page.** Planned work is listed at the end.

## Components

| Component                  | File                                                                                                     | Role                                                                                      |
| -------------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Renderer exports           | `LoomRenderer.js`                                                                                        | `render`, `stopSurface`, `createPortal`, roots, error handlers                            |
| Host config                | `LoomHostConfig.js`                                                                                      | The reconciler's mutation-mode hooks; places subtrees; flushes                            |
| Instances and type records | `LoomTypes.js`                                                                                           | `Instance`, `TextInstance`, one type record per host type, tag allocator, root containers |
| Buffer writer              | `LoomBuffer.js`                                                                                          | Opcodes, definitions, string interning, props blocks, style sections, `commit`            |
| Registered styles          | `LoomStyleIds.js`                                                                                        | Hidden style IDs set by the `StyleSheet.create` override                                  |
| React Native contract      | `LoomRNContract.js`                                                                                      | Every React Native module the renderer imports, in one file                               |
| Selection                  | `LoomSelect.js`                                                                                          | Reads the `jsRenderer` setting once                                                       |
| Events                     | `LoomEvents.js`, `LoomEventUtils.js`, `LoomResponder.js`, `LoomSyntheticEvent.js`, `LoomTouchHistory.js` | See [JS events](/architecture/js-events)                                                  |
| Inspector data             | `LoomInspector.js`                                                                                       | Element inspector and DevTools inspect-on-device (development only)                       |
| React version hooks        | `LoomReactVersion.js`                                                                                    | Host config hooks that only newer reconcilers call                                        |
| JSX runtime                | `LoomJsxRuntime.js`                                                                                      | Turns `View` and `Text` elements into host elements                                       |

Other files in the same folder build on the renderer: signals (`LoomSignals.js`, `LoomBind.js`,
`LoomHooks.js`, `LoomComponent.js`; see [Signals](/guide/signals/)) and snapshots
(`LoomSnapshot.js`, `LoomShell.js`; see [snapshots](/architecture/snapshots)).

### Serving the exports

`src/Libraries/Renderer/shims/ReactFabric.js` is the module React Native loads as the renderer.
It asks `LoomSelect.isEnabled()`, which reads `nativeFabricUIManager.loomSettings.jsRenderer`
once, and exports either `LoomRenderer.js` or the stock `ReactFabric-dev` / `ReactFabric-prod`.
Both are in the bundle; nothing in the app imports either directly. The same selection decides
whether `StyleSheet.create` registers style IDs and whether the JSX runtime elides wrappers.

The build is wired by the Metro integration (`integration/metro.js`):

- `react-reconciler` imports from the renderer resolve to Loom's own copy, pinned to 0.34.0
  (`lib/jsRenderer.js` throws if the version differs).
- That reconciler gets the app's `react`, never another copy, and the app's `scheduler`, which
  must be `index.native.js`.
- `react/jsx-runtime` resolves to `LoomJsxRuntime.js` outside the renderer.

## Instances and type records

A host instance is a plain object. Its field names are those of Fabric's `canonical` object, so
code reading `fiber.stateNode.node`, `stateNode.canonical.nativeTag` or `currentProps` works.

```js
Instance     {nativeTag, type, currentProps, propCount, internalInstanceHandle,
              placed, hidden, children, publicInstance, container, _node}
TextInstance {nativeTag, text, internalInstanceHandle, placed, hidden,
              publicInstance, container, _node}
```

`node`, `canonical` and `viewConfig` are accessors on the prototype, so they cost nothing per
instance. `node` calls `loomNode` on first read (below).

| Field                    | Meaning                                                                                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nativeTag`              | Allocated in JavaScript, starting at 2 and stepping by 2, never reused. `allocateTags(n)` hands out `n` consecutive slots. Text views take two, because their raw text child gets `tag + 2` |
| `type`                   | The type record                                                                                                                                                                             |
| `currentProps`           | The props of the last commit; event listeners are read from here                                                                                                                            |
| `propCount`              | The number of keys in `currentProps`, kept so an update can tell whether keys were removed without a second loop                                                                            |
| `internalInstanceHandle` | The fiber; native stores it and passes it back with each event                                                                                                                              |
| `placed`                 | The node's `CREATE` has been written                                                                                                                                                        |
| `hidden`                 | Hide requested while the node was not yet placed                                                                                                                                            |
| `children`               | Pending children, before placement only                                                                                                                                                     |

A **type record** is built once per host type name from its view config:
`{id, name, viewConfig, attrs, process, diffs}`. `attrs` maps a prop name to a key ID, and a
prop missing from it is never sent. `process` holds the attributes' `process` functions
(`processColor`, `transform`, ...). `diffs` holds custom `diff` functions other than React
Native's known ones (insets, points, sizes, matrices). One shared style table holds the same
maps for style attributes. Key IDs are global: an attribute name has one ID in every type and
in the style table. A nested attribute set other than `style` is dropped, with a
development-only error.

## The host config

Mutation mode. During render nothing reaches native.

| Hook                                                                               | Behavior                                                                                                                                                          |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createInstance`, `createTextInstance`                                             | Build the JavaScript instance only. A string outside a `<Text>` logs `Text strings must be rendered within a <Text> component.` in development and does not throw |
| `appendInitialChild`                                                               | Pushes onto the parent's pending `children`                                                                                                                       |
| `finalizeInitialChildren`, `shouldSetTextContent`                                  | `false`                                                                                                                                                           |
| `getRootHostContext`, `getChildHostContext`                                        | `{isInAParentText}`, true under text host types. It picks `RCTText` or `RCTVirtualText` for a text element                                                        |
| `appendChild`, `appendChildToContainer`, `insertBefore`, `insertInContainerBefore` | An unplaced child writes its subtree (below); a placed child is moved with `APPEND` or `INSERT`                                                                   |
| `removeChild`, `removeChildFromContainer`                                          | `REMOVE`                                                                                                                                                          |
| `commitUpdate`                                                                     | Prop diff; then `currentProps` is replaced                                                                                                                        |
| `commitTextUpdate`                                                                 | `TEXT`                                                                                                                                                            |
| `hideInstance`, `unhideInstance` (and the text variants)                           | See below                                                                                                                                                         |
| `resetAfterCommit`                                                                 | Flushes                                                                                                                                                           |
| `detachDeletedInstance`                                                            | Clears `publicInstance` and `_node`                                                                                                                               |
| `isPrimaryRenderer`                                                                | `false`, as in Fabric                                                                                                                                             |
| `supportsMicrotasks`, `scheduleMicrotask`                                          | `true`, `queueMicrotask`                                                                                                                                          |
| `getCurrentUpdatePriority`, `setCurrentUpdatePriority`, `resolveUpdatePriority`    | A module variable, `0` outside event dispatch; `DefaultEventPriority` when it is `0`                                                                              |

React fibers of renders that React discards never reach native, because nothing is written until
placement.

**Containers.** A container is `{containerTag, publicInstance}`, one per root. A portal passes
the bare root tag, and the container hooks accept both. A portal must target the tag of the root
that renders it, so its ops belong to that root's commit.

**Writing a subtree at placement.** When React appends or inserts an unplaced node, a depth-first
walk writes it: a `CREATE` per instance carrying its parent's tag (so a new subtree needs no
`APPEND`), a `CREATE_TEXT` per string, a `HIDE` right after the create of a node whose `hidden`
is set, then every node is marked placed. A text view whose only child is a string writes that
string inside its own `CREATE` and native creates the raw text node with the reserved `tag + 2`.
A new subtree's root is then attached with the `INSERT` or `APPEND` the host hook writes.

**Hide.** Hidden state is separate from props. For a placed instance, `HIDE` and `UNHIDE` are
written; both are idempotent in native. For an unplaced instance (for example `<Activity
mode="hidden">` mounted inside a new parent, where the visibility effect runs before the
ancestor is placed) the `hidden` flag is set and the subtree walk adds the `HIDE`. A hidden raw
text node is left out of its paragraph.

**Flush.** `resetAfterCommit` returns when nothing was written. Otherwise it resets the writer,
then calls `loomCommit`, so a call that throws never replays its ops. Native stores every
definition before it can fail on an op, so definitions need no resend either. Signal updates use
the same buffer and flush from a microtask; React's commit flushes whatever is pending, and the
microtask finds nothing.

**Roots.** Every root is concurrent; `render`'s `concurrentRoot` argument is ignored. `render`
uses the `onUncaughtError`, `onCaughtError` and `onRecoverableError` options when given and
React Native's error dialog (LogBox, with component stacks) otherwise.

### Exports

Served at the `ReactFabric` shim path:

- `render`, `stopSurface`, `unmountComponentAtNode`, `createPortal`
- `dispatchCommand`, `sendAccessibilityEvent`, which go through `node`
- `findNodeHandle` (the tag), `findHostInstance_DEPRECATED`
- `getNodeFromInternalInstanceHandle` (returns `fiber.stateNode.node`),
  `getPublicInstanceFromInternalInstanceHandle`, `getPublicInstanceFromRootTag`,
  `isChildPublicInstance` (development only)

React DevTools and Fast Refresh attach through `reconciler.injectIntoDevTools()`. In development
builds the injection also receives `getInspectorDataForInstance` and
`getInspectorDataForViewAtPoint` from `LoomInspector.js`. The host config reports
`rendererPackageName: 'react-native-renderer'` and `rendererVersion: '19.3.0'`.

## The commit buffer

Two `Float64Array`s and one plain array are reused across commits and doubled when full.

| Part                        | Holds                                                                                                    |
| --------------------------- | -------------------------------------------------------------------------------------------------------- |
| `defs`                      | Definitions first needed since the last commit                                                           |
| `ops` (`buf` in the writer) | The tree and prop ops of the commit                                                                      |
| `side`                      | Values that are not numbers: names, text, fibers, objects, arrays, long strings. Cleared after each call |

`loomCommit(rootTag, defsBuffer, defsLength, opsBuffer, opsLength, side)` is the single call.
Native reads all of `defs` before the first op, so an op can always use a definition from the
same commit, and a malformed op never leaves the tables incomplete.

<LoomDiagram name="jsrbuffer" />

### Definitions

Native keeps definitions for the life of the runtime.

| Op                  | Operands                                      |
| ------------------- | --------------------------------------------- |
| `DEFINE_KEY` (1)    | key ID, side index of the attribute name      |
| `DEFINE_TYPE` (2)   | type ID, side index of the host type name     |
| `DEFINE_STRING` (3) | string ID, side index of the text             |
| `DEFINE_STYLE` (4)  | style ID, entry count, then that many entries |

### Ops

| Op                         | Operands                                                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `CREATE` (5)               | `tag`, `typeId * 4 + flags`, side index of the fiber, `parent` if flag 1, side index of the text if flag 2, then a props block |
| `CREATE_TEXT` (6)          | `tag`, `textIndex * 2 + hasParent`, `parent` if set                                                                            |
| `UPDATE` (7)               | `tag`, props block                                                                                                             |
| `TEXT` (8)                 | `tag`, side index of the text                                                                                                  |
| `APPEND` (9)               | parent tag, child tag                                                                                                          |
| `INSERT` (10)              | parent tag, child tag, before tag                                                                                              |
| `REMOVE` (11)              | parent tag, child tag                                                                                                          |
| `HIDE` (12), `UNHIDE` (13) | `tag`                                                                                                                          |
| `ADOPT` (14)               | `tag`, side index of the fiber: a replayed node takes a JavaScript instance (see [snapshots](/architecture/snapshots))         |

The container's tag is the root tag. Opcodes from 15 are reserved. The reader rejects them, a
definition op in the ops region, and any other op in `defs`.

### Props block and entries

`nProps, nProps entries, nStyle, nStyle entries`. In the style count, `-1` means the style is
unchanged, `0` means the node now has no style, and a value below `-1` is `-(count + 2)`: a
style **delta** of `count` entries that native adds to the node's baseline. An entry is two slots,
`keyId * 8 + kind` and a value.

<LoomDiagram name="jsrentry" />

| Kind                    | Value slot                                          |
| ----------------------- | --------------------------------------------------- |
| `NUMBER` (0)            | the number                                          |
| `TRUE` (1), `FALSE` (2) | unused; a function prop is written as `TRUE`        |
| `RESET` (3)             | unused: the prop was `null`, `undefined` or removed |
| `STRING` (4)            | a string ID                                         |
| `SIDE` (5)              | an index into `side`                                |
| `STYLE_REF` (6)         | a registered style ID; style sections only          |

**String interning.** A string value of at most 32 characters is interned (a `Map` gives its ID
and the first use writes `DEFINE_STRING`, up to 4096 strings). Longer strings and text content go
through `side`.

### Props in JavaScript

- **`CREATE`.** `for...in` over the props. For every key except `children` and `style` with a
  non-null value: look up `type.attrs[key]`, skip if absent, run `type.process[key]` if present,
  write the entry. Then the style section.
- **`UPDATE`.** `commitUpdate` first runs a cheap pass (`sameProps`): when every value is
  identical, or a fresh copy with the same contents, nothing is written. Otherwise one pass over
  `newProps` writes the keys that changed. Only when fewer keys of `newProps` exist in `oldProps`
  than `propCount` does a second loop over `oldProps` write `RESET` for removed keys. When nothing
  changed, no op is written.
- **What counts as changed.** `newProps[key] !== oldProps[key]`, except that a function is written
  (as `TRUE`) only when its presence changes, and an object or array with a new reference is
  compared with the type's `diff` function or with `deepDiffer` (functions compare equal) and
  written only when different.
- **`process`** runs only on values being written. Color strings are cached by string
  (512 entries).

### Style

A style section is the node's whole style as an ordered list of layers. JavaScript walks it and
writes it; it never flattens or diffs it.

- An **array** is walked in order, recursively; falsy entries are skipped.
- A **registered style** (an object `StyleSheet.create` returned) is one `STYLE_REF`.
- **Any other object** writes an entry for each key that has a style key ID, after `process`.
  `null` and `undefined` are written as `RESET`.

**Registered styles.** Loom's override of `StyleSheet.create` stores an ID in a non-enumerable
property (`$$loomStyleId`, set before the development freeze). The first time a style ID is used,
the writer emits `DEFINE_STYLE` with its entries, processed once, up to 4096 styles. Platform and
dynamic colors stay unresolved in `side` and are resolved when applied.

**Style delta.** For `RCTView`, `RCTText` and `RCTVirtualText`, whose props never reach a
component descriptor of their own, an `UPDATE` whose old and new style are one plain object each,
or arrays of the same length that differ in one plain-object layer, sends only the changed keys.
It falls back to the whole section when a key was removed or a later layer sets a changed key.

## Native side

### `loomCommit`

Implemented in `LoomBindingLoomCommit.cpp`.

1. **Find the surface.** The surface's renderer is created by its first commit. A commit for a
   surface that is gone returns.
2. **Read**, on the JavaScript thread (`LoomCommitReader.cpp`). One pass over `defs` and then
   `ops` by pointer produces a C++ op list. JSI is used only for the `side` entries the buffer
   refers to, and `side` objects are converted to `folly::dynamic` here. Each created node gets an
   identity, and its fiber is kept as a weak instance handle. For a component with a descriptor
   of its own (a custom native component), the reader also parses its props into `Props` the way
   Fabric does, from the same JavaScript values.
3. **Submit.** A commit is applied inline on the submitting thread when it is small (64 op units,
   with text counted extra) and recent small commits have been cheap (a moving average under
   3 ms), or when the `inlineCommits` setting is on; otherwise it goes to the
   [worker](/architecture/overview). A commit that creates or changes text is forced synchronous
   when the host cannot measure text off the UI thread or a prop reaches host text state.
4. **Apply** (`LoomCommitApply.cpp`), through the renderer's core API:
   - `CREATE`: props (top-level entries, then the merged style), `createNode`, an identity,
     inline text, and the insert into the parent named in the op;
   - `UPDATE`: a props patch, applied with `cloneNodeWithNewProps`; a commit made only of
     updates may take the paint-only path (`tryCommitPaintOnlyProps`) and skip layout;
   - `TEXT`, `APPEND`, `INSERT`, `REMOVE`, `HIDE`, `UNHIDE`, `ADOPT` through the matching core
     calls (`updateRawText`, `insertChildTag`, `removeChildTag`, `setOffscreenHidden`,
     `setInstanceHandle`);
   - then `completeRoot` runs layout and builds the mount batch, which the host applies on the
     main thread.
5. **Node lifetime.** `REMOVE` deletes the node and its subtree, and React never reinserts a
   removed node. Tags the renderer dropped are returned to the reader, which forgets their parsed
   props; the apply step forgets their style baselines.
6. **Validation** (native debug builds only), before applying: every tag an op names exists or is
   created earlier in the commit, and every ID is defined. A failure calls `abortCommit` with the
   op offset and does not throw into JavaScript, because React has already finished its mutation
   phase and cannot recover. Release builds skip it. An op that fails in apply is skipped and
   logged once per commit.

### Tables

`DEFINE_*` ops fill four tables that live as long as the runtime (`Tables` in
`LoomCommitFormat.h`): keys, types (with the component roles from the platform's classifier),
strings, and styles. Only the JavaScript thread reads or changes them, and a decoded commit
holds pointers into them that stay valid because nothing is ever removed. A key ID is resolved
to its name once, in the reader, so applying an entry does no string lookup. A registered style
is parsed once, is immutable, and is shared by every node that refers to it.

### Style merge and the React baseline

<LoomDiagram name="jsrstyle" />

- **Merge.** The layers of a style section are applied in order into one flat style. For each key
  the last layer that has it wins, and `RESET` removes the key.
- **Baseline.** Each node keeps the flat style React last committed. Only `loomCommit` writes it.
- **Diff.** The merged style is compared with the baseline. Changed keys go into the patch, keys
  that are gone are set to `null`, and the merged style becomes the baseline. A style delta
  skips the merge and edits the baseline directly.
- `setNativeProps`, Native Animated and Reanimated write the node's props but never the baseline.
  A re-render with an equal style therefore applies nothing and leaves an imperative or animated
  value in place, as in Fabric.
- A key that is both a style key and a top-level attribute (`tintColor`, `backgroundColor`, ...)
  is applied from the top-level entries first and the style diff second.

### Values and boundaries

`NUMBER`, `TRUE`, `FALSE`, `RESET` and `STRING` entries are applied as typed values; `SIDE`
values arrive already converted. The apply step builds a `folly::dynamic` props map per node,
which the core's props path takes, and from there the usual public formats are produced only for
nodes that need them: `ReadableMap` for Android view managers, `RawProps` for custom component
descriptors, `Props::rawProps` for compatibility shadow nodes and `NSDictionary` for iOS legacy
interop.

### Node handles

`loomNode(tag, componentName, fiber)` returns a host object that NativeDOM, the `ref`'s public
instance, `getNodeFromInternalInstanceHandle` consumers and `stateNode.node` readers accept. It
never waits for the worker: it uses the identity the reader assigned, so a node created in a
commit that has not been applied yet already has a handle. It returns `null` for an unknown tag.
The compatibility shadow node (what Reanimated's `shadowNodeFromValue` needs) is made for the
components that need one. Handles to a removed node are inert.

## Where work runs

| Work                                               | Where                  | Why                                                        |
| -------------------------------------------------- | ---------------------- | ---------------------------------------------------------- |
| Deciding which props changed                       | JavaScript             | Both prop objects are there                                |
| Dropping unknown keys                              | JavaScript             | One table lookup per changed key; unknown keys never cross |
| Walking style objects and arrays                   | JavaScript             | In-engine enumeration is cheaper than through JSI          |
| `process` functions                                | JavaScript             | They run only on written values; colors are cached         |
| Deep-comparing object props                        | JavaScript             | C++ keeps no copy of the old value                         |
| Reading the buffer, converting `side` values       | C++, JavaScript thread | JSI is only legal there                                    |
| Merging style layers, diffing against the baseline | C++, apply thread      | Typed values, compared in place                            |
| Node creation, child edits, hide, text             | C++, apply thread      | From the op list                                           |
| Layout, text measurement, mount batch              | C++, worker or inline  | As for every Loom commit                                   |
| Applying views                                     | Platform, main thread  | One batch                                                  |
| Events, responder, public instances                | JavaScript             | [JS events](/architecture/js-events)                       |

## Scheduling and priority

React's scheduler is React Native's native scheduler (`scheduler/index.native.js`), which runs
on the thread that runs JavaScript: the JS thread, or the main thread in main-thread mode. See
[Choosing a mode](/guide/modes).

Update priority is a single variable in the host config. It is `0` during render and commit, and
`resolveUpdatePriority` then answers `DefaultEventPriority`. The event dispatcher sets it to the
priority of the event's category for the duration of its batch and restores the previous value,
so an update made in a press handler is scheduled as discrete work and one made in a scroll handler as continuous work.
Discrete updates flush through `queueMicrotask`, as in React Native.

## Verification and tooling

- Jest tests in `src/Libraries/Renderer/loom/__tests__/` run the host config, signals and
  snapshot paths against `react-reconciler` 0.34.
- The C++ tests under `src/ReactCommon/react/renderer/loom/tests` and
  `hosts/headless/tests` run the core without a device.
- `apps/loom-bench-app/src/bench/differential.ts` is a test-only wrapper around the writer that
  logs what is written for each host node, so two configurations can be compared. It lives in
  the app, not in the renderer.
- `apps/loom-bench-app/bench/` runs both renderers from one build (`fabric-js` and `loom-js`
  arms), counts native views per screen against stock (`view-counts.js`, `check.sh`), and reports
  per-commit JavaScript and native time (`commits.js`).
- `loomCommitStats()` returns per-commit numbers when profiling is on: definition and op slots,
  `side` entries, op counts by code, read, submit and apply time, and nodes created, updated and
  removed. Writer time is kept by `LoomBuffer.js` in a profiling build.

## Extension points

- **The writer is a set of plain functions** (`writeProps`, `writeStyle`, `writeEntry`,
  `writeCreate`, `writeOp`), not methods of the host config, so other modules write the same
  entries. Signals (`LoomBind.js`) and fiber blocks do.
- **Opcodes are dispatched through one table** in the reader, so a new op adds a handler and
  touches no other op.
- **Tags come from one allocator**, `allocateTags(n)`, which can reserve a contiguous range.
- **Instance handles are opaque to native.** Native stores and returns whatever `side` value
  `CREATE` named; JavaScript resolves it. Fiber blocks use pseudo-fibers this way.
- **Event paths go through `eventPath(handle)`**, which a handle that is not a fiber can
  override.
- **Parsed styles shared between nodes are immutable**, so a per-node write copies first.
- **Definitions are append-only and versioned by ID.**

### Fiber blocks

Folding is compile-time. The `fold` feature of the Babel plugin (`react-native-loom/babel`) finds
each tree of two or more host nodes (`View`, `Text`, native components) in a module, hoists one
descriptor for it to module scope (`define`) and replaces the JSX with `block(descriptor, key,
[dynamic values], [holes])` (`LoomBlockRuntime.js`). Static props are baked into the descriptor.

At runtime, with the Loom JS renderer and `jsFold` on, a block is one host fiber of type
`LoomBlock:<id>`. React reconciles that one fiber, and `LoomBlock.js` writes the inner nodes into
the buffer on mount and only the changed slots on update. A child that is not a node (a component
with children, a fragment, an expression) is a hole: it stays an ordinary React child of the block,
in hole order. A text slot or a signal slot is written directly. Hydration adopts a block's nodes
like any others.

With another renderer, or with `jsFold` off, `block` builds the host elements the JSX would have
made, so one bundle runs everywhere. A tree the plugin cannot decide (spread props, props `View` or
`Text` rewrite themselves, a string child of a `View`, a key below the root) is left as JSX.

### Not built yet

Compiled or runtime templates (`CREATE_TEMPLATE`, `UPDATE_SLOTS`, `CLONE_SUBTREE`), native list
windowing, and a typed props entry point in the core that would avoid the `folly::dynamic` map per
node. The extension points above are what they would use.

## Related

- [Signals architecture](/architecture/signals)
- [Configuration](/reference/configuration)
