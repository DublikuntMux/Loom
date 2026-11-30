/**
 * Which JS renderer this app runs, decided once, the first time it is asked after the
 * native binding is installed (modules such as StyleSheet can ask before that; they get
 * `false` and the answer is not kept). The `ReactFabric` shim and `StyleSheet.create`
 * both read it from here.
 */
'use strict';

let selected = null;

function isEnabled() {
  if (selected === null) {
    const ui = global.nativeFabricUIManager;
    if (ui == null) {
      return false;
    }
    const settings = ui.loomSettings;
    selected = settings != null && settings.jsRenderer === 'loom';
  }
  return selected;
}

module.exports = {isEnabled};
