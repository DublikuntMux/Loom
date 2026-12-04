/**
 * `measureText(text, style, {width, numberOfLines})`: the size a `<Text style={style}>` holding `text` gets, from
 * the platform text layout a mounted `Text` is measured with. Synchronous; usable before rendering anything.
 */
'use strict';

const COLOR_KEYS = ['color', 'backgroundColor', 'textDecorationColor', 'textShadowColor'];

function fail(message) {
  throw new TypeError('measureText: ' + message);
}

function firstRootTag() {
  for (const tag of require('./LoomRoots').keys()) {
    return tag;
  }
  return null;
}

function measureText(text, style, options) {
  if (typeof text !== 'string') {
    fail(`text must be a string, got ${text === null ? 'null' : typeof text}.`);
  }
  const width = options != null ? options.width : undefined;
  if (width !== undefined && !(typeof width === 'number' && width > 0)) {
    fail(`width must be a positive number of density-independent pixels, got ${String(width)}.`);
  }
  const lines = options != null ? options.numberOfLines : undefined;
  if (lines !== undefined && !(Number.isInteger(lines) && lines >= 0)) {
    fail(`numberOfLines must be a whole number (0 for no limit), got ${String(lines)}.`);
  }
  const manager = global.nativeFabricUIManager;
  const native = manager != null ? manager.loomMeasureText : undefined;
  if (typeof native !== 'function') {
    fail('it needs the Loom renderer, which this app is not running.');
  }
  const surfaceId = firstRootTag();
  if (surfaceId == null) {
    fail('no Loom surface is running yet. Call it after AppRegistry starts the app (in a component or effect).');
  }
  const flat = Object.assign({}, require('../../StyleSheet/flattenStyle').default(style));
  const {processColor} = require('./LoomRNContract');
  for (const key of COLOR_KEYS) {
    if (flat[key] != null) {
      const processed = processColor(flat[key]);
      if (processed == null) {
        fail(`style.${key} ${JSON.stringify(flat[key])} is not a color.`);
      }
      flat[key] = processed;
    }
  }
  return native(surfaceId, text, {style: flat}, width, lines);
}

module.exports = {measureText};
