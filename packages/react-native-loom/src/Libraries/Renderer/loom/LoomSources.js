/**
 * Native signal sources: values the UI thread produces (a scroll offset, a pan, the keyboard) and styles computed from
 * them, applied natively in the same frame without JavaScript (core/LoomSources.cpp).
 *
 *   const scroll = useScrollSource();
 *   <ScrollView scrollSource={scroll}>...</ScrollView>
 *   <View style={{opacity: scroll.y.interpolate([0, 120], [1, 0]), transform: [{translateY: scroll.y.multiply(-0.5)}]}} />
 *
 * A native value goes in a paint style key (`opacity`, a border radius, a shadow; a color from `interpolate` with color
 * outputs) or a transform operation (`translateX`, `translateY`, `scale`, `scaleX`, `scaleY`, `rotate` in degrees). Its first-frame value is computed here with every source at 0.
 */
'use strict';

const IS_NATIVE_VALUE = Symbol.for('react-native-loom.nativeValue');
const IS_SOURCE = Symbol.for('react-native-loom.nativeSource');

const KIND_SCROLL = 1;
const KIND_PAN = 2;
const KEYBOARD_SOURCE = 1;
const ENV_SOURCE = 2;

const NUMBER_KEYS = new Set(['opacity', 'shadowOpacity', 'shadowRadius', 'elevation']);
const COLOR_KEYS = new Set(['backgroundColor', 'tintColor', 'shadowColor']);

/** Whether `key` takes a color: `interpolate` with color outputs. */
function isColorKey(key) {
  return COLOR_KEYS.has(key) || (key.startsWith('border') && key.endsWith('Color'));
}

function isNumberKey(key) {
  return NUMBER_KEYS.has(key) || (key.startsWith('border') && key.endsWith('Radius'));
}

function isColorTree(tree) {
  return Array.isArray(tree) && tree[0] === 'interpolateColor';
}
const TRANSFORM_OPS = new Set(['translateX', 'translateY', 'scale', 'scaleX', 'scaleY', 'rotate', 'rotateZ']);

let nextSourceId = ENV_SOURCE;
let used = false;

function isNativeValue(value) {
  return value !== null && typeof value === 'object' && value[IS_NATIVE_VALUE] === true;
}

function isSource(value) {
  return value !== null && typeof value === 'object' && value[IS_SOURCE] !== undefined;
}

function treeOf(operand, method) {
  if (isNativeValue(operand)) {
    if (isColorTree(operand.tree)) {
      throw new TypeError(`Loom: ${method}() takes a number or a native number, got a native color.`);
    }
    return operand.tree;
  }
  if (typeof operand === 'number' && Number.isFinite(operand)) {
    return operand;
  }
  throw new TypeError(
    `Loom: ${method}() takes a number or a native value, got ${String(operand)}. ` +
      'Native values are computed on the UI thread, so they can only combine with numbers and other native values.',
  );
}

function numbers(list, name) {
  if (!Array.isArray(list) || list.length < 2 || list.some(n => typeof n !== 'number' || !Number.isFinite(n))) {
    throw new TypeError(`Loom: interpolate() needs ${name} as an array of two or more numbers, got ${JSON.stringify(list)}.`);
  }
  return list;
}

/** Host colors (processColor) of `output` when it holds colors, or null when it holds numbers. */
function colorsOf(output) {
  if (!Array.isArray(output) || output.length < 2 || output.every(n => typeof n === 'number')) {
    return null;
  }
  const {processColor} = require('./LoomRNContract');
  return output.map(color => {
    const processed = typeof color === 'string' ? processColor(color) : null;
    if (typeof processed !== 'number') {
      throw new TypeError(
        `Loom: interpolate() outputs are all numbers or all color strings, got ${JSON.stringify(color)} in ${JSON.stringify(output)}.`,
      );
    }
    return processed;
  });
}

const proto = {
  interpolate(input, output, options) {
    if (isColorTree(this.tree)) {
      throw new TypeError('Loom: interpolate() is called on a native number, not on a native color.');
    }
    numbers(input, 'the input range');
    const colors = colorsOf(output);
    if (colors === null) {
      numbers(output, 'the output range');
    }
    if (input.length !== output.length) {
      throw new TypeError(
        `Loom: interpolate() needs as many outputs as inputs, got ${input.length} inputs and ${output.length} outputs.`,
      );
    }
    for (let i = 1; i < input.length; i++) {
      if (input[i] < input[i - 1]) {
        throw new TypeError(`Loom: interpolate() inputs must not decrease, got ${JSON.stringify(input)}.`);
      }
    }
    const extrapolate = options != null && options.extrapolate != null ? options.extrapolate : 'clamp';
    if (extrapolate !== 'clamp' && extrapolate !== 'extend') {
      throw new TypeError(`Loom: interpolate() extrapolate is 'clamp' or 'extend', got ${String(extrapolate)}.`);
    }
    const clamp = extrapolate === 'clamp';
    if (colors !== null) {
      return nativeValue(['interpolateColor', this.tree, input.slice(), colors, clamp, clamp]);
    }
    return nativeValue(['interpolate', this.tree, input.slice(), output.slice(), clamp, clamp]);
  },
  add(other) {
    return nativeValue(['add', this.tree, treeOf(other, 'add')]);
  },
  subtract(other) {
    return nativeValue(['sub', this.tree, treeOf(other, 'subtract')]);
  },
  multiply(other) {
    return nativeValue(['mul', this.tree, treeOf(other, 'multiply')]);
  },
  divide(other) {
    return nativeValue(['div', this.tree, treeOf(other, 'divide')]);
  },
  min(other) {
    return nativeValue(['min', this.tree, treeOf(other, 'min')]);
  },
  max(other) {
    return nativeValue(['max', this.tree, treeOf(other, 'max')]);
  },
  clamp(low, high) {
    return nativeValue(['clamp', this.tree, treeOf(low, 'clamp'), treeOf(high, 'clamp')]);
  },
};
proto[IS_NATIVE_VALUE] = true;

function nativeValue(tree) {
  const value = Object.create(proto);
  value.tree = tree;
  return value;
}

/** Two host colors (ARGB) mixed per channel, as a CSS color the style accepts. */
function mixColor(from, to, t) {
  const channel = shift => {
    const a = (from >>> shift) & 255;
    const b = (to >>> shift) & 255;
    return Math.round(a + (b - a) * t);
  };
  return `rgba(${channel(16)}, ${channel(8)}, ${channel(0)}, ${channel(24) / 255})`;
}

/** The value of `tree` with every source at 0: what the view shows before the first native update. */
function initialOf(tree) {
  if (typeof tree === 'number') {
    return tree;
  }
  const arg = i => initialOf(tree[i]);
  switch (tree[0]) {
    case 'source':
      return tree[1] === ENV_SOURCE ? envNow()[tree[2]] : 0;
    case 'add':
      return arg(1) + arg(2);
    case 'sub':
      return arg(1) - arg(2);
    case 'mul':
      return arg(1) * arg(2);
    case 'div': {
      const divisor = arg(2);
      return divisor === 0 ? 0 : arg(1) / divisor;
    }
    case 'min':
      return Math.min(arg(1), arg(2));
    case 'max':
      return Math.max(arg(1), arg(2));
    case 'clamp':
      return Math.min(Math.max(arg(1), arg(2)), Math.max(arg(2), arg(3)));
    case 'interpolateColor':
    case 'interpolate': {
      const x = arg(1);
      const input = tree[2];
      const output = tree[3];
      if (x <= input[0] && tree[4]) {
        return tree[0] === 'interpolateColor' ? mixColor(output[0], output[0], 0) : output[0];
      }
      if (x >= input[input.length - 1] && tree[5]) {
        const last = output[output.length - 1];
        return tree[0] === 'interpolateColor' ? mixColor(last, last, 0) : last;
      }
      let i = 1;
      while (i < input.length - 1 && x > input[i]) {
        i++;
      }
      const span = input[i] - input[i - 1];
      const t = span === 0 ? 0 : (x - input[i - 1]) / span;
      if (tree[0] === 'interpolateColor') {
        return mixColor(output[i - 1], output[i], Math.min(Math.max(t, 0), 1));
      }
      return output[i - 1] + (output[i] - output[i - 1]) * t;
    }
  }
  return 0;
}

function source(kind, channels) {
  used = true;
  const id = ++nextSourceId;
  const made = {[IS_SOURCE]: kind, id};
  for (let i = 0; i < channels.length; i++) {
    made[channels[i]] = nativeValue(['source', id, i]);
  }
  return made;
}

/** A scroll offset source: pass it to a ScrollView (or FlashList, LegendList, FlatList) as `scrollSource`. */
function createScrollSource() {
  return source(KIND_SCROLL, ['x', 'y']);
}

/**
 * A pan source: pass it to a View as `panSource`; `x`/`y` are the finger's translation, `active` 1 while down.
 * `release: 'spring'` (or `{stiffness, damping, mass, snapX, snapY}`) springs `x`/`y` natively from the finger's
 * velocity on release, to 0 or to the snap point it was heading for, instead of returning to 0 at once.
 */
function createPanSource(options) {
  const made = source(KIND_PAN, ['x', 'y', 'active']);
  const release = options != null ? options.release : undefined;
  if (release != null && release !== 'snap') {
    if (release !== 'spring' && (typeof release !== 'object' || Array.isArray(release))) {
      throw new TypeError(
        `Loom: usePanSource release is 'snap', 'spring' or {stiffness, damping, mass, snapX, snapY}, got ${JSON.stringify(release)}.`,
      );
    }
    const spec = release === 'spring' ? {} : release;
    for (const key of ['stiffness', 'damping', 'mass']) {
      if (spec[key] != null && !(typeof spec[key] === 'number' && spec[key] > 0)) {
        throw new TypeError(`Loom: usePanSource release.${key} must be a positive number, got ${JSON.stringify(spec[key])}.`);
      }
    }
    for (const key of ['snapX', 'snapY']) {
      if (spec[key] != null && (!Array.isArray(spec[key]) || spec[key].some(n => typeof n !== 'number' || !Number.isFinite(n)))) {
        throw new TypeError(`Loom: usePanSource release.${key} must be an array of numbers, got ${JSON.stringify(spec[key])}.`);
      }
    }
    const ui = manager();
    if (ui != null && typeof ui.loomSourceRelease === 'function') {
      ui.loomSourceRelease(made.id, spec);
    }
  }
  return made;
}

/** The keyboard: `height` in points over the window bottom, `progress` from 0 (hidden) to 1 (shown). */
const keyboardHeight = nativeValue(['source', KEYBOARD_SOURCE, 0]);
const keyboardProgress = nativeValue(['source', KEYBOARD_SOURCE, 1]);
const keyboard = {
  get height() {
    used = true;
    return keyboardHeight;
  },
  get progress() {
    used = true;
    return keyboardProgress;
  },
};

const ENV_CHANNELS = {
  'safe-area-inset-top': 0,
  'safe-area-inset-right': 1,
  'safe-area-inset-bottom': 2,
  'safe-area-inset-left': 3,
};
const envValues = new Map();

/** The window's current env values, read from native (safe area insets top, right, bottom, left; keyboard). */
function envNow() {
  const ui = manager();
  const values = ui != null && typeof ui.loomEnv === 'function' ? ui.loomEnv() : null;
  return Array.isArray(values) ? values : [0, 0, 0, 0, 0];
}

/**
 * An `env()` value as a read-only native value: `'safe-area-inset-top' | '-right' | '-bottom' | '-left'` or
 * `'keyboard-inset-height'`. It drives opacity and transforms natively like any source and starts at the current value.
 */
function useEnv(name) {
  used = true;
  if (name === 'keyboard-inset-height') {
    return keyboardHeight;
  }
  const channel = ENV_CHANNELS[name];
  if (channel === undefined) {
    throw new TypeError(
      `Loom: useEnv() takes one of ${[...Object.keys(ENV_CHANNELS), 'keyboard-inset-height'].join(', ')}, ` +
        `got ${JSON.stringify(name)}.`,
    );
  }
  let value = envValues.get(channel);
  if (value === undefined) {
    value = nativeValue(['source', ENV_SOURCE, channel]);
    envValues.set(channel, value);
  }
  return value;
}

function markUsed() {
  used = true;
}

function isUsed() {
  return used;
}

function manager() {
  return global.nativeFabricUIManager;
}

/** The degrees of a rotate value (`'45deg'`, `'1rad'`, 45), or null. */
function degrees(value) {
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value === 'string') {
    const match = /^(-?[\d.]+)(deg|rad)$/.exec(value.trim());
    if (match !== null) {
      const n = parseFloat(match[1]);
      return match[2] === 'rad' ? (n * 180) / Math.PI : n;
    }
  }
  return null;
}

/**
 * Splits a transform holding native values into the native spec (`[[op, tree]]`, static operations as constants) and
 * the transform to render first. Throws a TypeError naming the problem for an operation that cannot be native.
 */
function splitTransform(transform, where) {
  const spec = [];
  const initial = [];
  for (let i = 0; i < transform.length; i++) {
    const item = transform[i];
    const op = item != null && typeof item === 'object' ? Object.keys(item)[0] : undefined;
    const value = op !== undefined ? item[op] : undefined;
    if (op === undefined || !TRANSFORM_OPS.has(op)) {
      throw new TypeError(
        `Loom: ${where} has a transform with native values, so every operation in it runs natively, but ` +
          `${JSON.stringify(item)} cannot: only ${[...TRANSFORM_OPS].join(', ')} can. Move it to a parent view.`,
      );
    }
    if (isNativeValue(value)) {
      if (isColorTree(value.tree)) {
        throw new TypeError(`Loom: ${where} has transform ${op} set to a native color; it takes a number.`);
      }
      spec.push([op, value.tree]);
      const start = initialOf(value.tree);
      initial.push({[op]: op === 'rotate' || op === 'rotateZ' ? `${start}deg` : start});
      continue;
    }
    const constant = op === 'rotate' || op === 'rotateZ' ? degrees(value) : value;
    if (typeof constant !== 'number' || !Number.isFinite(constant)) {
      throw new TypeError(`Loom: ${where} has transform ${op}: ${JSON.stringify(value)}, which is not a number.`);
    }
    spec.push([op, constant]);
    initial.push(item);
  }
  return {spec, initial};
}

/**
 * A paint key a native value can drive, or a TypeError message. Layout keys (width, top, padding...) would need a
 * layout pass per frame, which this path skips on purpose.
 */
function checkKey(key, where, tree) {
  if (isColorKey(key)) {
    if (!isColorTree(tree)) {
      throw new TypeError(
        `Loom: ${where} sets "${key}" to a native number. A color takes value.interpolate(inputs, ['#fff', '#000']).`,
      );
    }
    return;
  }
  if (isColorTree(tree)) {
    throw new TypeError(`Loom: ${where} sets "${key}" to a native color; it takes a number.`);
  }
  if (!isNumberKey(key)) {
    throw new TypeError(
      `Loom: ${where} sets style "${key}" to a native value. Native values drive paint that changes without a ` +
        `layout pass: opacity, colors, border radii, shadows and transform (${[...TRANSFORM_OPS].join(', ')}). ` +
        (key === 'top' || key === 'left' || key === 'height' || key === 'width' || key === 'marginTop'
          ? 'Use transform: [{translateY: value}] (or translateX / scale) instead.'
          : `"${key}" cannot follow a native value.`),
    );
  }
}

/** Sends the view's native spec when it changed; `json` null unbinds. */
function syncBinding(instance, spec) {
  const json = spec === null ? null : JSON.stringify(spec);
  if (json === (instance.loomSourceJson ?? null)) {
    return;
  }
  instance.loomSourceJson = json;
  const ui = manager();
  if (ui == null || typeof ui.loomSourceBind !== 'function') {
    return; // stock renderer: the first-frame values stay
  }
  if (spec === null) {
    ui.loomSourceUnbind(instance.nativeTag);
  } else {
    ui.loomSourceBind(instance.nativeTag, spec);
  }
}

/** Attaches the view as the producer of `src` (or detaches it: `src` null). */
function syncProducer(instance, src) {
  const id = src !== null ? src.id : 0;
  if (id === (instance.loomSourceId ?? 0)) {
    return;
  }
  instance.loomSourceId = id;
  const ui = manager();
  if (ui == null || typeof ui.loomSourceAttach !== 'function') {
    return;
  }
  if (src === null) {
    ui.loomSourceDetach(instance.nativeTag);
  } else {
    ui.loomSourceAttach(instance.nativeTag, src.id, src[IS_SOURCE]);
  }
}

function dispose(instance, viewDeleted) {
  if (viewDeleted === true) {
    instance.loomSourceJson = null;
    instance.loomSourceId = 0;
    return; // native dropped everything with the node
  }
  syncBinding(instance, null);
  syncProducer(instance, null);
}

module.exports = {
  IS_SOURCE,
  KIND_SCROLL,
  KIND_PAN,
  isNativeValue,
  isSource,
  initialOf,
  createScrollSource,
  createPanSource,
  keyboard,
  useEnv,
  markUsed,
  isUsed,
  splitTransform,
  checkKey,
  syncBinding,
  syncProducer,
  dispose,
};
