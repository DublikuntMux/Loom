/**
 * The host component of a LoomList: a native scroll host (`LoomListView`) whose children are the rows. Its view config is
 * static, so it needs no UIManager round trip. The loom-only props (`loomListController`, `loomListState`) are read by the
 * host config and never reach native.
 *
 * @flow strict-local
 * @format
 */

'use strict';

import {__INTERNAL_VIEW_CONFIG} from '../Components/View/ViewNativeComponent';

const NativeComponentRegistry = require('../NativeComponent/NativeComponentRegistry');

const LoomListNativeComponent: $FlowFixMe = NativeComponentRegistry.get('LoomListView', () => ({
  uiViewClassName: 'LoomListView',
  bubblingEventTypes: {...__INTERNAL_VIEW_CONFIG.bubblingEventTypes},
  directEventTypes: {
    ...__INTERNAL_VIEW_CONFIG.directEventTypes,
    topLoomListEvent: {registrationName: 'onLoomListEvent'},
    topScroll: {registrationName: 'onScroll'},
    topScrollBeginDrag: {registrationName: 'onScrollBeginDrag'},
    topScrollEndDrag: {registrationName: 'onScrollEndDrag'},
    topMomentumScrollBegin: {registrationName: 'onMomentumScrollBegin'},
    topMomentumScrollEnd: {registrationName: 'onMomentumScrollEnd'},
  },
  validAttributes: {
    ...__INTERNAL_VIEW_CONFIG.validAttributes,
    horizontal: true,
    scrollEnabled: true,
    showsIndicator: true,
    bounces: true,
    overScrollMode: true,
    nestedScrollEnabled: true,
    keyboardDismissMode: true,
    snapToInterval: true,
    snapToItems: true,
    reorderable: true,
    pagingEnabled: true,
    decelerationRate: true,
    scrollsToTop: true,
    scrollEventThrottle: true,
    contentInsetTop: true,
    contentInsetBottom: true,
    // Written by the list core, one batch with the rows (LoomListController.cpp).
    loomOffset: true,
    loomShift: true,
    loomSeq: true,
    loomContentSize: true,
    loomMap: true,
    loomSticky: true,
    loomHold: true,
    loomListId: true,
    onLoomListEvent: true,
    onScroll: true,
    onScrollBeginDrag: true,
    onScrollEndDrag: true,
    onMomentumScrollBegin: true,
    onMomentumScrollEnd: true,
  },
}));

export default LoomListNativeComponent;
