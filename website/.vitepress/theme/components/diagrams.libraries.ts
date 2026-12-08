import type {Spec} from './layout';

/** Diagrams of the "For library authors" pages. */
export const librarySpecs: Record<string, Spec> = {
  libpaths: {
    title: 'Which part of Loom your library uses: most libraries need nothing; a component that wraps View or Text adds loomHost; native code that reaches into the renderer uses the C++ API.',
    lanes: ['JavaScript', 'Native'],
    cols: 4,
    nodes: [
      {id: 'js', lane: 0, col: 0, title: 'Your components', sub: 'built from React Native components'},
      {id: 'nothing', lane: 0, col: 1, title: 'Nothing to do', sub: 'they render as on Fabric', tone: 'green'},
      {id: 'wrap', lane: 0, col: 2, title: 'Your own View or Text', sub: 'a wrapper: style, theme, registry'},
      {id: 'host', lane: 0, col: 3, title: 'Add loomHost', sub: 'its trees fold too', tone: 'brand'},
      {id: 'nat', lane: 1, col: 0, title: 'Native views, modules', sub: "React Native's public native API"},
      {id: 'compat', lane: 1, col: 1, title: 'Nothing to do', sub: 'they work as on Fabric', tone: 'green'},
      {id: 'deep', lane: 1, col: 2, title: 'Renderer internals', sub: 'commits, layout, per-frame props'},
      {id: 'api', lane: 1, col: 3, title: 'Loom C++ API', sub: '<react/loom/Loom.h>', tone: 'brand'},
    ],
    edges: [
      {from: 'js', to: 'nothing'},
      {from: 'wrap', to: 'host'},
      {from: 'nat', to: 'compat'},
      {from: 'deep', to: 'api'},
    ],
  },

  libmodel: {
    title: 'Changing one prop: Fabric clones the node and its ancestors into a new tree and commits it; Loom writes the prop to the node by its tag.',
    lanes: ['Fabric', 'Loom'],
    cols: 4,
    nodes: [
      {id: 'f0', lane: 0, col: 0, title: 'Find the node', sub: 'walk the current tree'},
      {id: 'f1', lane: 0, col: 1, title: 'Clone to the root', sub: 'new immutable nodes'},
      {id: 'f2', lane: 0, col: 2, title: 'Commit the tree', sub: 'layout, diff old and new'},
      {id: 'f3', lane: 0, col: 3, title: 'Mount', sub: 'mutations on the UI thread'},
      {id: 'l0', lane: 1, col: 0, title: 'Tag', sub: 'the node’s number', tone: 'brand'},
      {id: 'l1', lane: 1, col: 1, title: 'Write the prop', sub: 'to the retained node', tone: 'brand'},
      {id: 'l2', lane: 1, col: 2, title: 'Layout if needed', sub: 'only for a layout prop', tone: 'brand'},
      {id: 'l3', lane: 1, col: 3, title: 'Frame', sub: 'one batch on the UI thread', tone: 'green'},
    ],
    edges: [
      {from: 'f0', to: 'f1'}, {from: 'f1', to: 'f2'}, {from: 'f2', to: 'f3'},
      {from: 'l0', to: 'l1'}, {from: 'l1', to: 'l2'}, {from: 'l2', to: 'l3'},
    ],
  },

  libfold: {
    title: 'A folded tree is one block. A wrapper component per View would split it; with loomHost the block runs the wrapper’s logic for each node instead.',
    lanes: ['Without loomHost', 'With loomHost'],
    cols: 4,
    nodes: [
      {id: 'a0', lane: 0, col: 0, title: '<View> tree', sub: 'View is your wrapper'},
      {id: 'a1', lane: 0, col: 1, title: 'Wrapper per node', sub: 'a component each, with hooks'},
      {id: 'a2', lane: 0, col: 2, title: 'Unfolded', sub: 'one fiber per element'},
      {id: 'a3', lane: 0, col: 3, title: 'Correct, not folded'},
      {id: 'b0', lane: 1, col: 0, title: '<View> tree', sub: 'View is your wrapper'},
      {id: 'b1', lane: 1, col: 1, title: 'One block', sub: 'no component per node', tone: 'brand'},
      {id: 'b2', lane: 1, col: 2, title: 'loomHost per node', sub: 'props, ref, subscription', tone: 'brand'},
      {id: 'b3', lane: 1, col: 3, title: 'Folded', sub: 'same result, fewer fibers', tone: 'green'},
    ],
    edges: [
      {from: 'a0', to: 'a1'}, {from: 'a1', to: 'a2'}, {from: 'a2', to: 'a3'},
      {from: 'b0', to: 'b1'}, {from: 'b1', to: 'b2'}, {from: 'b2', to: 'b3'},
    ],
  },

  libhost: {
    title: 'What Loom does with loomHost’s result: props are written with the node, the ref is attached once the node exists natively, and a subscription re-runs loomHost and writes new props with no render.',
    lanes: ['Render', 'Commit', 'Later'],
    cols: 4,
    nodes: [
      {id: 'call', lane: 0, col: 0, title: 'loomHost(props, env)', sub: 'per View / Text node', tone: 'brand'},
      {id: 'props', lane: 0, col: 1, title: 'props', sub: 'become the node’s props'},
      {id: 'create', lane: 1, col: 1, title: 'Node created', sub: 'with those props'},
      {id: 'ref', lane: 1, col: 2, title: 'ref(instance)', sub: 'after the commit is sent'},
      {id: 'sub', lane: 1, col: 3, title: 'subscribe(notify)', sub: 'what the props depend on'},
      {id: 'change', lane: 2, col: 3, title: 'Theme changes', sub: 'notify()'},
      {id: 'again', lane: 2, col: 1, title: 'loomHost again', sub: 'new props written, no render', tone: 'green'},
    ],
    edges: [
      {from: 'call', to: 'props'},
      {from: 'props', to: 'create'},
      {from: 'create', to: 'ref'},
      {from: 'ref', to: 'sub'},
      {from: 'sub', to: 'change'},
      {from: 'change', to: 'again'},
    ],
  },

  liblanes: {
    title: 'Three ways to write a prop from native code, by how often and how it should last.',
    lanes: ['Your code', 'Loom'],
    cols: 4,
    nodes: [
      {id: 'w1', lane: 0, col: 0, title: 'updateProps', sub: 'like a React commit'},
      {id: 'w2', lane: 0, col: 1, title: 'updateAnimatedProps', sub: 'every frame, coalesced'},
      {id: 'w3', lane: 0, col: 2, title: 'updateAnimatedFrame', sub: 'many views, one call'},
      {id: 'w4', lane: 0, col: 3, title: 'updateNativeProps', sub: 'like setNativeProps'},
      {id: 'node', lane: 1, col: 1, span: 2, title: 'The node, by tag', sub: 'layout only when a prop needs it', tone: 'brand'},
      {id: 'view', lane: 1, col: 3, title: 'Native view', sub: 'one batch per frame', tone: 'green'},
    ],
    edges: [
      {from: 'w1', to: 'node'},
      {from: 'w2', to: 'node'},
      {from: 'w3', to: 'node'},
      {from: 'w4', to: 'node'},
      {from: 'node', to: 'view'},
    ],
  },

  libthreads: {
    title: 'Where each part of the API runs. With loom.js=main the JS thread is the UI thread; the same rules hold.',
    lanes: ['JS thread', 'Commit thread', 'UI thread', 'Any thread'],
    cols: 3,
    nodes: [
      {id: 'from', lane: 0, col: 0, title: 'Runtime::from(rt)'},
      {id: 'synced', lane: 0, col: 1, title: 'synced() reads', sub: 'waits for JS’s own commits'},
      {id: 'commit', lane: 1, col: 0, title: 'onLayoutCommitted', sub: 'do not touch views'},
      {id: 'frame', lane: 2, col: 0, title: 'onFrameApplied'},
      {id: 'before', lane: 2, col: 1, title: 'beforeNextFrame'},
      {id: 'paint', lane: 2, col: 2, title: 'updateAnimatedFrame', sub: 'paint straight to views', tone: 'green'},
      {id: 'latest', lane: 3, col: 0, title: 'latest() reads', sub: 'never blocks'},
      {id: 'writes', lane: 3, col: 1, title: 'prop writes', sub: 'all lanes'},
      {id: 'subs', lane: 3, col: 2, title: 'subscriptions'},
    ],
    edges: [],
  },

  libvalues: {
    title: 'Native values: a source publishes numbers from any thread; expressions over sources are evaluated every frame on the UI thread and reach view props, observers and your own bindings with no JavaScript.',
    lanes: ['Publish', 'Evaluate', 'Use'],
    cols: 3,
    nodes: [
      {id: 'src', lane: 0, col: 0, title: 'loom::Source', sub: '"acme.audio.level", any thread', tone: 'brand'},
      {id: 'kind', lane: 0, col: 1, title: 'SourceKind', sub: 'one source per view'},
      {id: 'js', lane: 0, col: 2, title: 'JavaScript', sub: 'createSource, scroll, pan'},
      {id: 'expr', lane: 1, col: 1, title: 'Expression', sub: 'source.mul(2), interpolate', tone: 'brand'},
      {id: 'prop', lane: 2, col: 0, title: 'A view prop', sub: 'written every frame', tone: 'green'},
      {id: 'obs', lane: 2, col: 1, title: 'observe()', sub: 'your callback on change'},
      {id: 'bind', lane: 2, col: 2, title: 'loom::Binding', sub: 'your own view'},
    ],
    edges: [
      {from: 'src', to: 'expr'},
      {from: 'kind', to: 'expr'},
      {from: 'js', to: 'expr'},
      {from: 'expr', to: 'prop'},
      {from: 'expr', to: 'obs'},
      {from: 'expr', to: 'bind'},
    ],
  },
};
