/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#import <React/RCTView.h>

NS_ASSUME_NONNULL_BEGIN

/**
 * LoomList's scroll host on iOS (plan 6.2): a UIScrollView that holds the rows at their content positions. It publishes
 * its offset to the list core and applies what the core sends in a mount batch (offset, shift, sticky row, hold).
 */
@interface RCTLoomListView : RCTView

@property (nonatomic, assign) BOOL horizontal;
@property (nonatomic, assign) BOOL scrollEnabled;
@property (nonatomic, assign) BOOL showsIndicator;
@property (nonatomic, assign) BOOL bounces;
@property (nonatomic, assign) BOOL reorderable;
@property (nonatomic, assign) CGFloat loomContentSize;
@property (nonatomic, copy, nullable) NSArray<NSNumber *> *loomMap;
@property (nonatomic, copy, nullable) NSArray<NSNumber *> *loomOffset;
@property (nonatomic, copy, nullable) NSArray<NSNumber *> *loomShift;
@property (nonatomic, copy, nullable) NSArray<NSNumber *> *loomAnimateTo;
@property (nonatomic, copy, nullable) NSArray<NSNumber *> *loomSticky;
@property (nonatomic, assign) BOOL loomHold;
@property (nonatomic, copy, nullable) RCTDirectEventBlock onScroll;
@property (nonatomic, copy, nullable) RCTDirectEventBlock onScrollBeginDrag;
@property (nonatomic, copy, nullable) RCTDirectEventBlock onScrollEndDrag;
@property (nonatomic, copy, nullable) RCTDirectEventBlock onMomentumScrollBegin;
@property (nonatomic, copy, nullable) RCTDirectEventBlock onMomentumScrollEnd;

@end

NS_ASSUME_NONNULL_END
