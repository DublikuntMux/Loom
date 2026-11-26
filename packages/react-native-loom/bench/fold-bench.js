/**
 * Fold microbench: element creation, mount and update of the same trees, plain against runtime-folded (and
 * compile-folded, once the Babel feature exists), in PRODUCTION React with the native commit mocked.
 * Run: `yarn bench:fold`. Numbers are ms per operation (median of rounds); lower is better.
 */
'use strict';

global.__DEV__ = false;

jest.mock('../src/Libraries/Renderer/loom/LoomBuffer', () => ({
  OP_CREATE: 5, OP_CREATE_TEXT: 6, OP_TEXT: 8, OP_APPEND: 9, OP_INSERT: 10, OP_REMOVE: 11, OP_HIDE: 12, OP_UNHIDE: 13, OP_ADOPT: 14,
  sideIndex: value => value,
  writeProps: () => 0,
  writeUpdate: () => {},
  writeOp: () => {},
  writeCreate: () => {},
  writeCreateText: () => {},
  sameProps: () => true,
  hasOps: () => false,
  commit: () => {},
  takeProfile: () => null,
  defineKey: name => name,
  defineType: name => name,
  styleTable: {attrs: {}, process: {}},
}));

jest.mock('../src/Libraries/Renderer/loom/LoomRNContract', () => ({
  createPublicInstance: () => null,
  createPublicTextInstance: () => null,
  createPublicRootInstance: () => null,
  deepFreezeAndThrowOnMutationInDev: () => {},
  ViewConfigRegistry: {get: () => ({validAttributes: {}})},
  insetsDiffer: () => false,
  pointsDiffer: () => false,
  sizesDiffer: () => false,
  matricesDiffer: () => false,
  deepDiffer: () => true,
  processColor: value => value,
  UIManager: {registerEventHandler: () => {}},
  RawEventEmitter: {},
  FeatureFlags: {},
  ErrorDialog: {showErrorDialog: () => false},
  dispatchNativeEvent: () => {},
  getNodeFromPublicInstance: () => null,
  getNativeTagFromPublicInstance: () => 0,
  getInternalInstanceHandleFromPublicInstance: () => null,
}));

const path = require('path');
const real = require('react/jsx-runtime');
const {hostConfig} = require('../src/Libraries/Renderer/loom/LoomHostConfig');
const {hooks} = require('../src/Libraries/Renderer/loom/LoomReactVersion');
const Fold = require('../src/Libraries/Renderer/loom/LoomFold');
const createReconciler = require(path.resolve(__dirname, '../../../node_modules/react-reconciler'));

function guarded(config) {
  return new Proxy(config, {
    get(target, prop) {
      if (prop in target) {
        return target[prop];
      }
      if (typeof prop !== 'string' || prop === 'then' || prop === 'toJSON') {
        return undefined;
      }
      if (prop.slice(0, 8) === 'supports') {
        return false;
      }
      return function missingHostMethod() {
        throw new Error('host method not implemented: ' + prop);
      };
    },
  });
}

const babel = require('@babel/core');
const RN = {View: 'RCTView', Text: 'LoomText'};

jest.mock('../src/Libraries/Renderer/loom/LoomJsxRuntime', () => {
  const real = require('react/jsx-runtime');
  return {jsx: real.jsx, jsxs: real.jsxs, isFolding: () => true};
});
jest.mock('../src/Libraries/Components/View/View', () => ({default: 'RCTView'}));
jest.mock('../src/Libraries/Components/View/ViewNativeComponent', () => ({default: 'RCTView'}), {virtual: true});
jest.mock('../src/Libraries/Text/Text', () => ({default: 'LoomText', loomBlockTextProps: props => ({...props, accessible: false, allowFontScaling: true, ellipsizeMode: 'tail'})}), {virtual: true});

/** The jsx runtime of the `runtime` mode: what LoomJsxRuntime does for a host element. */
const runtimeJsx = {
  Fragment: real.Fragment,
  jsx: (type, props, key) => (type === 'RCTView' || type === 'LoomText' ? Fold.fold(real, type, props, key, real.jsx) : real.jsx(type, props, key)),
  jsxs: (type, props, key) => (type === 'RCTView' || type === 'LoomText' ? Fold.fold(real, type, props, key, real.jsxs) : real.jsxs(type, props, key)),
};

const MODES = ['plain', 'runtime', 'compile'];

/** Compiles a tree source for a mode and returns its exports. */
function load(source, mode) {
  const plugins = [];
  if (mode === 'compile') {
    plugins.push([require.resolve('../babel'), {signals: false}]);
  }
  plugins.push(['@babel/plugin-transform-react-jsx', {runtime: 'automatic'}], '@babel/plugin-transform-modules-commonjs');
  const {code} = babel.transformSync(source, {filename: '/bench/' + mode + '.js', babelrc: false, configFile: false, plugins, compact: false});
  const module = {exports: {}};
  const requireFor = name => {
    if (name === 'react-native') {
      return RN;
    }
    if (name === 'react/jsx-runtime') {
      return mode === 'runtime' ? runtimeJsx : real;
    }
    if (name === 'react-native/Libraries/Renderer/loom/LoomBlockRuntime') {
      return require('../src/Libraries/Renderer/loom/LoomBlockRuntime');
    }
    throw new Error('unexpected require ' + name);
  };
  new Function('module', 'exports', 'require', code)(module, module.exports, requireFor);
  return module.exports;
}

const HEAD = "import {View, Text} from 'react-native';\n";
const TREES = {
  profile: HEAD + `
    function Chip({label, n}) { return <View style={{margin: 4}}><Text numberOfLines={1}>{label + n}</Text></View>; }
    export function Item({n}) {
      return (
        <View style={{flex: 1}}>
          <View style={{height: 80}}>
            <View style={{width: 60, height: 60}} />
            <View style={{flex: 1}}><Text style={{fontSize: 18}}>{'Name ' + n}</Text><Text style={{fontSize: 12}}>handle</Text></View>
          </View>
          <View style={{flexDirection: 'row'}}><Chip label="a" n={n} /><Chip label="b" n={n} /><Chip label="c" n={n} /><Chip label="d" n={n} /><Chip label="e" n={n} /></View>
          <Text style={{fontSize: 14}}>{'Bio ' + n}</Text>
        </View>
      );
    }`,
  deep: HEAD + `
    export function Item({n}) {
      return (<View style={{padding: 1, opacity: 1 - (n % 3) / 10}}><View style={{padding: 2}}><View style={{padding: 3}}><View style={{padding: 4}}><View style={{padding: 5}}><View style={{padding: 6}}>
        <View style={{padding: 7}}><View style={{padding: 8}}><View style={{padding: 9}}><View style={{padding: 10}}><View style={{padding: 11}}><View style={{padding: 12}}>
          <Text style={{fontSize: 12}}>{'leaf ' + n}</Text>
        </View></View></View></View></View></View></View></View></View></View></View></View>);
    }`,
  row: HEAD + `
    export function Item({n}) {
      return (
        <View style={{flexDirection: 'row', padding: 8}}>
          <View style={{width: 40, height: 40}} />
          <View style={{flex: 1}}><Text style={{fontSize: 16}}>{'Title ' + n}</Text><Text style={{fontSize: 12}}>{'Subtitle ' + n}</Text></View>
          <Text style={{fontSize: 12}}>{'' + n}</Text>
        </View>
      );
    }`,
  components: HEAD + `
    function Cell({n, i}) { return <View style={{margin: 2}}><View style={{padding: 1}}><Text style={{fontSize: 12}}>{'c' + i + ' ' + n}</Text></View></View>; }
    export function Item({n}) {
      const cells = [];
      for (let i = 0; i < 20; i++) cells.push(<Cell key={i} n={n} i={i} />);
      return <View style={{flex: 1}}><View style={{flex: 1}}>{cells}</View></View>;
    }`,
};

const SCALE = {profile: 40, deep: 60, row: 100, components: 20};

function median(list) {
  return list.slice().sort((a, b) => a - b)[Math.floor(list.length / 2)];
}

function measure(mode, tree) {
  const reconciler = createReconciler(guarded({...hostConfig, ...hooks}));
  Fold.init('RCTView', real);
  const Component = load(TREES[tree], mode).Item;
  const copies = SCALE[tree];
  let tag = 1;
  const newRoot = () => reconciler.createContainer({containerTag: tag++, publicInstance: null}, 1, null, false, null, '', () => {}, () => {}, () => {}, () => {});
  const flush = (element, root) => {
    reconciler.updateContainerSync(element, root, null, null);
    reconciler.flushSyncWork();
  };
  const creation = [];
  const kept = new Array(copies);
  const mount = [];
  const update = [];
  const App = ({n}) => {
    const kids = [];
    for (let i = 0; i < copies; i++) {
      kids.push(real.jsx(Component, {n}, i));
    }
    return real.jsxs(real.Fragment, {children: kids});
  };
  for (let round = 0; round < (process.env.ROUNDS ? Number(process.env.ROUNDS) : 90); round++) {
    // creation: the elements one render of the tree makes (the components' bodies run: element work only)
    let start = process.hrtime.bigint();
    for (let rep = 0; rep < 50; rep++) {
      for (let i = 0; i < copies; i++) {
        kept[i] = Component({n: round, i, label: 'a'}); // kept: an unused element could be optimised away
      }
    }
    creation.push(Number(process.hrtime.bigint() - start) / 1e6 / 50); // 50 repetitions: above the timer's noise
    const root = newRoot();
    start = process.hrtime.bigint();
    flush(real.jsx(App, {n: 0}), root);
    mount.push(Number(process.hrtime.bigint() - start) / 1e6);
    start = process.hrtime.bigint();
    flush(real.jsx(App, {n: 1}), root);
    update.push(Number(process.hrtime.bigint() - start) / 1e6);
    flush(null, root);
  }
  return {creation: median(creation.slice(10)), mount: median(mount.slice(10)), update: median(update.slice(10))};
}

it('fold microbench', () => {
  // One (mode, tree) per process (bench/run-fold-bench.js): modes in one process share JIT state and skew each other.
  const mode = process.env.ONLY_MODE;
  const tree = process.env.ONLY_TREE;
  const result = measure(mode, tree);
  for (let pass = 0; pass < 2; pass++) {
    const again = measure(mode, tree);
    result.creation = Math.min(result.creation, again.creation);
    result.mount = Math.min(result.mount, again.mount);
    result.update = Math.min(result.update, again.update);
  }
  process.stdout.write('RESULT ' + JSON.stringify({mode, tree, ...result}) + '\n');
});
