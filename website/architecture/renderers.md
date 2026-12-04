---
aside: false
---

# Building a renderer

Loom's native side doesn't depend on React. React is one renderer on top of it: the React renderer
([JS renderer](/architecture/js-renderer)) decides what changes, and the commit buffer underneath says
how a change reaches native. The host API, `react-native-loom/host`, is that lower layer with no React
in it.

Any UI framework with a custom-renderer API (one that creates, updates and moves nodes) can be plugged
in on top of the host API. It gets the same native side React gets: layout and text on the worker, one
buffer per commit, native views and library components, styles and transitions. A framework can render
a whole surface, or own one view inside a React app.

The host API is unstable. It changes when the commit format changes, and its version is
`PROTOCOL_VERSION`.

## The layers

- **`LoomBuffer.js`** writes the [commit buffer](/architecture/js-renderer#the-commit-buffer):
  opcodes, definitions, interned strings and styles. It depends on React Native's style and color
  processing, but not on React.
- **`LoomHost.js`** (`react-native-loom/host`) turns the buffer into node calls: create, update,
  place, remove and hide nodes, then commit. It also routes events.
- **`LoomHostConfig.js`** is React's host config. It writes the same buffer directly, because it
  needs what React alone uses: folded blocks, hydration of a replayed snapshot, LoomList cells and
  signal bindings.

The two upper layers share tags and the buffer, so both can render into one surface. Ops written by
either one go out with the next commit.

## Version check

The writer's `PROTOCOL_VERSION` and native's `loomProtocolVersion` (`kProtocolVersion` in
`LoomCommitFormat.h`) must match. A development build logs an error on the first commit when they
don't, which usually means the app wasn't rebuilt after updating Loom. Bump both numbers on any change
to opcodes, operands, entry kinds or the layout of `defs`.

## Nodes

```js
import Host from 'react-native-loom/host';

const root = Host.createRoot(rootTag);
const card = Host.createNode('RCTView', {style: {padding: 12, borderRadius: 8}});
const label = Host.createNode('RCTText', {style: {fontSize: 16}});
const text = Host.createText('Hello');

Host.append(root, card);
Host.append(card, label);
Host.append(label, text);
Host.commit(root);

Host.setText(text, 'Hello again'); // one TEXT op
Host.setProps(card, {style: {padding: 12, borderRadius: 12}}); // only borderRadius is written
Host.commit(root);
```

- **`createNode(name, props)`** takes the name of a registered native component, the same name a
  view config is registered under: `'RCTView'`, `'RCTText'`, `'RCTImageView'`, or a library's view.
  Props go through the view config, as they do for React, so styles, colors, transforms and Loom's
  `transition` and `when` work the same way.
- **`createText(text)`** makes a raw text node. Its parent is an `RCTText`, or an `RCTVirtualText`
  for nested text.
- **`setProps(node, props)`** replaces the props and writes only the keys that changed. A style is
  compared key by key.
- **`append`, `insert`, `remove` and `setHidden`** place nodes. A removed node can't be placed again.
- **`commit(root)`** sends what was written since the last commit as one commit of the root's
  surface. Batch writes and commit once, for example in a microtask.

## Roots

A renderer gets a surface from `AppRegistry`, without React:

```js
AppRegistry.registerRunnable('App', ({rootTag}) => {
  const root = Host.createRoot(rootTag);
  // ...build the tree, then Host.commit(root)
});
```

`createRoot(rootTag, viewTag)` renders into an existing native view of a surface instead, such as a
React `View` with `collapsable={false}`. That is how a single screen can use another renderer inside a
React app.

## Events

Native has one event handler per runtime. A host API node gets its own events: set a handler with
`setEventHandler(node, handler)`, and it is called as `handler(node, topLevelType, payload, category)`.
Events for React's nodes still go to React ([JS events](/architecture/js-events)).

- **`eventNames(topLevelType)`** gives the prop names an event reaches, from the view config
  registry: `'topTouchEnd'` gives `{bubbled: 'onTouchEnd', captured: 'onTouchEndCapture'}`, and a
  direct event gives `{direct}`.
- **`bubble(node, visit)`** walks from the node up to its root and stops when `visit` returns true.
  A renderer uses it for its own bubbling.

Touch events reach every view. An event a view sends only when its prop is set, such as `onLayout`,
needs that prop: set it to a function or to `true`.

## Plugging in a framework

A renderer maps the framework's node operations onto the host API:
- creating an element calls `createNode` with a native component name, and a text node calls `createText`
- a prop or text change calls `setProps` or `setText`
- inserting, moving and removing children call `append`, `insert` and `remove`
- after a batch of changes, one `commit` goes out, for example from a microtask

The framework's compiler or JSX transform points at that renderer the usual way, through its Babel
preset in `babel.config.js`; Metro needs nothing extra. Native events come back to the node's handler,
and the renderer finds the framework's listener by walking `bubble` with the names from `eventNames`.

## Signals

`react-native-loom/signals` exports the signal core (`signal`, `computed`, `effect`, `batch`,
`untracked`) with no React in it. A renderer with its own reactivity doesn't need it: it calls
`setProps` or `setText` when a value changes, and that writes one small op per change. A host API node
does not subscribe to Loom signals, so native-bound signals (`{native: true}`), LoomList item signals
and the compiler's bindings stay React-only.

## What stays React-only

These come from the React renderer and the compiler, not from the buffer:
- folded blocks (templates)
- snapshot replay and hydration
- LoomList cells and binding programs
- signal bindings to host props
- refs to public instances and the `ReactNativeElement` API
- devtools
