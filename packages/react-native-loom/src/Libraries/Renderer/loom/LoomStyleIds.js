/**
 * Registered style IDs. `StyleSheet.create` gives each style object an ID in a
 * hidden, non-enumerable property; the object is otherwise unchanged.
 */
'use strict';

const STYLE_ID_KEY = '$$loomStyleId';
const MAX_STYLES = 4096;

const styles = [null]; // id -> style object; id 0 is unused

function registerStyle(style) {
  if (style == null || typeof style !== 'object' || styles.length > MAX_STYLES) {
    return;
  }
  Object.defineProperty(style, STYLE_ID_KEY, {value: styles.length});
  styles.push(style);
}

function getStyleId(style) {
  return style[STYLE_ID_KEY];
}

function getRegisteredStyle(id) {
  return styles[id];
}

function registeredStyleCount() {
  return styles.length;
}

module.exports = {
  STYLE_ID_KEY,
  registerStyle,
  getStyleId,
  getRegisteredStyle,
  registeredStyleCount,
};
