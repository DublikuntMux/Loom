/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#import "RCTLoomListView.h"

#import <QuartzCore/QuartzCore.h>
#import <React/RCTUtils.h>
#import <React/UIView+React.h>
#import <react/renderer/loom/list/LoomListC.h>

@interface RCTLoomListView () <UIScrollViewDelegate>
@end

@implementation RCTLoomListView {
  UIScrollView *_scrollView;
  CGFloat _contentSize;
  double _mapX0;
  double _mapBias;
  NSInteger _offsetSeq;
  NSInteger _shiftSeq;
  NSInteger _animateSeq;
  NSArray<NSNumber *> *_pendingOffset;
  CGFloat _pendingShift;
  BOOL _hasPendingShift;
  // A shift that arrives while the scroll view is decelerating cannot move `contentOffset` without stopping the
  // deceleration, so the momentum is carried on by hand (plan 6.2, step 0).
  CADisplayLink *_momentum;
  CGFloat _momentumVelocity;
  CFTimeInterval _momentumLast;
  CFTimeInterval _lastTime;
  CGFloat _lastOffset;
  CGFloat _velocity;
  /** The core has set this scroll view's offset at least once; before that its own offset is not published. */
  BOOL _coreOffsetApplied;
  NSInteger _stickyTag;
  CGFloat _stickyFlow;
  CGFloat _stickySize;
  CGFloat _stickyNext;
  NSTimeInterval _lastDispatch;
}

- (instancetype)initWithFrame:(CGRect)frame
{
  if ((self = [super initWithFrame:frame])) {
    _scrollEnabled = YES;
    _showsIndicator = YES;
    _bounces = YES;
    _offsetSeq = _shiftSeq = _animateSeq = -1;
    _scrollView = [[UIScrollView alloc] initWithFrame:self.bounds];
    _scrollView.delegate = self;
    _scrollView.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
    _scrollView.scrollsToTop = NO;  // the status-bar tap goes through scrollViewShouldScrollToTop: below
    [super insertSubview:_scrollView atIndex:0];
    [self setClipsToBounds:YES];
  }
  return self;
}

#pragma mark - Children are the rows: they live in the scroll view, at their content positions

- (void)insertReactSubview:(UIView *)subview atIndex:(NSInteger)atIndex
{
  [_scrollView insertSubview:subview atIndex:atIndex];
}

- (void)removeReactSubview:(UIView *)subview
{
  [subview removeFromSuperview];
}

- (NSArray<UIView *> *)reactSubviews
{
  return _scrollView.subviews;
}

- (void)didUpdateReactSubviews
{
}

#pragma mark - Geometry

- (BOOL)isHorizontal
{
  return _horizontal;
}

- (CGFloat)mainOffset
{
  return _horizontal ? _scrollView.contentOffset.x : _scrollView.contentOffset.y;
}

- (CGFloat)mainViewport
{
  return _horizontal ? _scrollView.bounds.size.width : _scrollView.bounds.size.height;
}

- (void)setMainOffset:(CGFloat)offset
{
  _scrollView.contentOffset = _horizontal ? CGPointMake(offset, 0) : CGPointMake(0, offset);
}

- (void)layoutSubviews
{
  [super layoutSubviews];
  _scrollView.frame = self.bounds;
  [self applyContentSize];
  if (_pendingOffset != nil) {
    NSArray<NSNumber *> *pending = _pendingOffset;
    _pendingOffset = nil;
    [self setMainOffset:pending[0].doubleValue];
  }
  if (_hasPendingShift) {
    _hasPendingShift = NO;
    [self applyShift:_pendingShift];
  }
  [self applySticky];
  // The viewport changed: the core plans again around the same anchor (once it owns the position).
  [self publishScroll:0];
}

- (void)applyContentSize
{
  CGSize size = _horizontal ? CGSizeMake(_contentSize, 1) : CGSizeMake(1, _contentSize);
  if (!CGSizeEqualToSize(_scrollView.contentSize, size)) {
    _scrollView.contentSize = size;
  }
}

#pragma mark - Properties

- (void)setHorizontal:(BOOL)horizontal
{
  _horizontal = horizontal;
  _scrollView.alwaysBounceHorizontal = horizontal && _bounces;
  _scrollView.alwaysBounceVertical = !horizontal && _bounces;
}

- (void)setScrollEnabled:(BOOL)value
{
  _scrollEnabled = value;
  _scrollView.scrollEnabled = value;
}

- (void)setShowsIndicator:(BOOL)value
{
  _showsIndicator = value;
  _scrollView.showsVerticalScrollIndicator = value;
  _scrollView.showsHorizontalScrollIndicator = value;
}

- (void)setBounces:(BOOL)value
{
  _bounces = value;
  _scrollView.bounces = value;
}

- (void)setLoomContentSize:(CGFloat)size
{
  _contentSize = size;
  [self applyContentSize];
}

- (void)setLoomMap:(NSArray<NSNumber *> *)map
{
  if (map.count >= 2) {
    _mapX0 = map[0].doubleValue;
    _mapBias = map[1].doubleValue;
  }
}

- (void)setLoomOffset:(NSArray<NSNumber *> *)value
{
  if (value.count < 2 || value[1].integerValue == _offsetSeq) {
    return;
  }
  _offsetSeq = value[1].integerValue;
  _coreOffsetApplied = YES;
  [self stopMomentum];
  // Applied in layoutSubviews, after the rows of the same batch are placed, so both reach the screen together.
  _pendingOffset = value;
  [self setNeedsLayout];
}

- (void)setLoomShift:(NSArray<NSNumber *> *)value
{
  if (value.count < 2 || value[1].integerValue == _shiftSeq) {
    return;
  }
  _shiftSeq = value[1].integerValue;
  _coreOffsetApplied = YES;
  _pendingShift = value[0].doubleValue;
  _hasPendingShift = YES;
  [self setNeedsLayout];
}

- (void)setLoomAnimateTo:(NSArray<NSNumber *> *)value
{
  if (value.count < 2 || value[1].integerValue == _animateSeq) {
    return;
  }
  _animateSeq = value[1].integerValue;
  CGPoint target = _horizontal ? CGPointMake(value[0].doubleValue, 0) : CGPointMake(0, value[0].doubleValue);
  [_scrollView setContentOffset:target animated:YES];
}

- (void)setLoomHold:(BOOL)hold
{
  _loomHold = hold;
  _scrollView.alpha = hold ? 0 : 1;
}

- (void)setLoomSticky:(NSArray<NSNumber *> *)values
{
  if (_stickyTag != 0) {
    UIView *previous = [_scrollView viewWithTag:_stickyTag];
    previous.transform = CGAffineTransformIdentity;
    previous.layer.zPosition = 0;
  }
  if (values.count < 5 || values[0].doubleValue == 0) {
    _stickyTag = 0;
    return;
  }
  _stickyTag = values[1].integerValue;
  _stickyFlow = values[2].doubleValue;
  _stickySize = values[3].doubleValue;
  _stickyNext = values[4].doubleValue;
  [self applySticky];
}

- (void)applySticky
{
  if (_stickyTag == 0) {
    return;
  }
  UIView *view = [self rowWithReactTag:_stickyTag];
  if (view == nil) {
    return;
  }
  CGFloat y = MAX([self mainOffset], _stickyFlow);
  if (_stickyNext >= 0) {
    y = MIN(y, _stickyNext - _stickySize);
  }
  CGFloat shift = y - _stickyFlow;
  // A pinned row sits at the viewport edge, over rows created after it: subview order would draw them over it.
  view.layer.zPosition = 1;
  view.transform = _horizontal ? CGAffineTransformMakeTranslation(shift, 0) : CGAffineTransformMakeTranslation(0, shift);
}

- (UIView *)rowWithReactTag:(NSInteger)tag
{
  for (UIView *view in _scrollView.subviews) {
    if (view.reactTag.integerValue == tag) {
      return view;
    }
  }
  return nil;
}

#pragma mark - Shift (an edge correction): the rows moved by the same delta in this batch

- (void)applyShift:(CGFloat)delta
{
  CGFloat target = [self mainOffset] + delta;
  if (_scrollView.isDecelerating) {
    CGFloat velocity = _velocity;
    [self setMainOffset:target];
    [self startMomentum:velocity];
  } else {
    [self setMainOffset:target];
  }
}

- (void)startMomentum:(CGFloat)velocity
{
  if (fabs(velocity) < 10) {
    return;
  }
  _momentumVelocity = velocity;
  _momentumLast = CACurrentMediaTime();
  if (_momentum == nil) {
    _momentum = [CADisplayLink displayLinkWithTarget:self selector:@selector(momentumStep:)];
    [_momentum addToRunLoop:[NSRunLoop mainRunLoop] forMode:NSRunLoopCommonModes];
  }
}

- (void)momentumStep:(CADisplayLink *)link
{
  CFTimeInterval now = CACurrentMediaTime();
  CFTimeInterval dt = now - _momentumLast;
  _momentumLast = now;
  CGFloat max = MAX(0, _contentSize - [self mainViewport]);
  CGFloat next = [self mainOffset] + _momentumVelocity * dt;
  _momentumVelocity *= pow(UIScrollViewDecelerationRateNormal, dt * 1000.0);
  if (next < 0 || next > max || fabs(_momentumVelocity) < 20) {
    [self setMainOffset:MIN(MAX(next, 0), max)];
    [self stopMomentum];
    return;
  }
  [self setMainOffset:next];
}

- (void)stopMomentum
{
  [_momentum invalidate];
  _momentum = nil;
}

#pragma mark - UIScrollViewDelegate

- (double)reportedOffset
{
  double x = [self mainOffset];
  return (x >= _mapX0 || _mapX0 <= 0) ? x + _mapBias : x * (_mapX0 + _mapBias) / _mapX0;
}

- (void)emitScroll:(RCTDirectEventBlock)block
{
  if (block == nil) {
    return;
  }
  double offset = [self reportedOffset];
  CGSize viewport = _scrollView.bounds.size;
  block(@{
    @"contentOffset" : @{@"x" : @(_horizontal ? offset : 0), @"y" : @(_horizontal ? 0 : offset)},
    @"contentSize" : @{@"width" : @(_horizontal ? _contentSize : viewport.width), @"height" : @(_horizontal ? viewport.height : _contentSize)},
    @"layoutMeasurement" : @{@"width" : @(viewport.width), @"height" : @(viewport.height)},
    @"velocity" : @{@"x" : @(_horizontal ? _velocity : 0), @"y" : @(_horizontal ? 0 : _velocity)},
    @"target" : self.reactTag,
  });
}

- (void)scrollViewDidScroll:(UIScrollView *)scrollView
{
  CFTimeInterval now = CACurrentMediaTime();
  CGFloat offset = [self mainOffset];
  if (_lastTime > 0 && now > _lastTime) {
    _velocity = (offset - _lastOffset) / (now - _lastTime);
  }
  _lastTime = now;
  _lastOffset = offset;
  [self publishScroll:_velocity];
  [self applySticky];
  [self emitScroll:_onScroll];
}

- (void)scrollViewWillBeginDragging:(UIScrollView *)scrollView
{
  [self stopMomentum];
  [self emitScroll:_onScrollBeginDrag];
}

- (void)scrollViewDidEndDragging:(UIScrollView *)scrollView willDecelerate:(BOOL)decelerate
{
  [self emitScroll:_onScrollEndDrag];
  if (!decelerate) {
    _velocity = 0;
    [self publishScroll:0];
  }
}

- (void)scrollViewWillBeginDecelerating:(UIScrollView *)scrollView
{
  [self emitScroll:_onMomentumScrollBegin];
}

- (void)scrollViewDidEndDecelerating:(UIScrollView *)scrollView
{
  _velocity = 0;
  [self publishScroll:0];
  [self emitScroll:_onMomentumScrollEnd];
}

/**
 * Publishes the offset to the list core. Before the core has placed the first frame the scroll view's own offset is
 * not where the list is (the first offset arrives in the batch that completes it); publishing it would make the core
 * abandon its staged initial jump.
 */
- (void)publishScroll:(CGFloat)velocity
{
  if (!_coreOffsetApplied) {
    return;
  }
  LoomListPublish((int)self.reactTag.integerValue, [self mainOffset], velocity);
}

// The status-bar tap is a jump like any other: the core prepares the start before the offset moves (plan 9.1).
- (BOOL)scrollViewShouldScrollToTop:(UIScrollView *)scrollView
{
  [_scrollView setContentOffset:CGPointZero animated:YES];
  return NO;
}

#pragma mark - Taps (native rows have no JS responder)

- (void)touchesEnded:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  [super touchesEnded:touches withEvent:event];
  UITouch *touch = touches.anyObject;
  if (touch != nil && !_scrollView.isDragging && !_scrollView.isDecelerating) {
    CGPoint point = [touch locationInView:_scrollView];
    LoomListPublishPress((int)self.reactTag.integerValue, point.x, point.y, 0);
  }
}

#pragma mark - Accessibility

- (BOOL)accessibilityScroll:(UIAccessibilityScrollDirection)direction
{
  CGFloat step = [self mainViewport] * 0.75;
  CGFloat delta = (direction == UIAccessibilityScrollDirectionDown || direction == UIAccessibilityScrollDirectionRight) ? step : -step;
  CGFloat max = MAX(0, _contentSize - [self mainViewport]);
  CGFloat target = MIN(MAX([self mainOffset] + delta, 0), max);
  [_scrollView setContentOffset:_horizontal ? CGPointMake(target, 0) : CGPointMake(0, target) animated:YES];
  return YES;
}

- (void)dealloc
{
  [self stopMomentum];
}

@end
