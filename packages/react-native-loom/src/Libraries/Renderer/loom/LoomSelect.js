/**
 * Which JS renderer this app runs, decided once, the first time it is asked.
 * The `ReactFabric` shim and `StyleSheet.create` both read it from here.
 */
'use strict';

const {FeatureFlags} = require('./LoomRNContract');

const settings = global.nativeFabricUIManager != null ? global.nativeFabricUIManager.loomSettings : null;

const enabled =
  settings != null &&
  settings.jsRenderer === 'loom' &&
  FeatureFlags.enableNativeEventTargetEventDispatching() === false;

module.exports = {enabled};
