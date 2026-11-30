/**
 * LoomRNContract for Jest: the same members, resolved from the installed `react-native` package (in an app
 * the module sits inside the materialized react-native tree, so its relative paths work there and not
 * here). The members that come through `react-native/react-private-interface` are the real ones.
 */
'use strict';

const PrivateInterface = require('react-native/react-private-interface');
const rn = path => require('react-native/' + path).default;

module.exports = {
  get ViewConfigRegistry() {
    return PrivateInterface.ReactNativeViewConfigRegistry;
  },
  get RawEventEmitter() {
    return PrivateInterface.RawEventEmitter;
  },
  get dispatchNativeEvent() {
    return PrivateInterface.dispatchNativeEvent;
  },
  get FeatureFlags() {
    // As LoomRNContract: Loom's own copy of the flags module (react-native's private interface exports it only from 0.88).
    return require('../../src/src/private/featureflags/ReactNativeFeatureFlags');
  },
  get ErrorDialog() {
    return PrivateInterface.ReactFiberErrorDialog;
  },
  get createPublicInstance() {
    return PrivateInterface.createPublicInstance;
  },
  get createPublicTextInstance() {
    return PrivateInterface.createPublicTextInstance;
  },
  get createPublicRootInstance() {
    return PrivateInterface.createPublicRootInstance;
  },
  get UIManager() {
    return global.nativeFabricUIManager;
  },
  get getNodeFromPublicInstance() {
    return PrivateInterface.getNodeFromPublicInstance;
  },
  get getNativeTagFromPublicInstance() {
    return PrivateInterface.getNativeTagFromPublicInstance;
  },
  get getInternalInstanceHandleFromPublicInstance() {
    return PrivateInterface.getInternalInstanceHandleFromPublicInstance;
  },
  get deepFreezeAndThrowOnMutationInDev() {
    return PrivateInterface.deepFreezeAndThrowOnMutationInDev;
  },
  get deepDiffer() {
    return rn('Libraries/Utilities/differ/deepDiffer');
  },
  get processColor() {
    return rn('Libraries/StyleSheet/processColor');
  },
  get insetsDiffer() {
    return rn('Libraries/Utilities/differ/insetsDiffer');
  },
  get pointsDiffer() {
    return rn('Libraries/Utilities/differ/pointsDiffer');
  },
  get sizesDiffer() {
    return rn('Libraries/Utilities/differ/sizesDiffer');
  },
  get matricesDiffer() {
    return rn('Libraries/Utilities/differ/matricesDiffer');
  },
};
