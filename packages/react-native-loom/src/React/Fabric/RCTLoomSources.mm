/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The iOS producers of Loom's native sources (core/LoomSources.h): pan recognizers on views with a pan source, pinch,
// rotation and press recognizers on views with a gesture source, a hover recognizer for a pointer source, and
// the keyboard height every frame (shown, hidden, interactively dismissed). Each runs only once something uses it.

#import <QuartzCore/QuartzCore.h>
#import <UIKit/UIKit.h>

#if LOOM_RENDERER
#import <react/renderer/loom/core/LoomInteraction.h>
#import <react/renderer/loom/core/LoomSources.h>

using namespace facebook::react;

@interface RCTLoomPanTarget : NSObject <UIGestureRecognizerDelegate>
@property (nonatomic, assign) Tag tag;
@property (nonatomic, assign) LoomSources::Kind kind;
/** A pan source: one pan recognizer. A gesture source: pinch, rotation and press, recognized together. */
@property (nonatomic, strong) NSArray<UIGestureRecognizer *> *recognizers;
@end

@implementation RCTLoomPanTarget {
  CGFloat _scale;
  CGFloat _rotation;
  BOOL _pressed;
  /** Pan: the centroid of the fingers' touch-down points (window), their count, and the distance the fingers
   * moved before the pan was recognized. */
  CGPoint _down;
  NSUInteger _downs;
  CGPoint _slop;
}

- (instancetype)initWithTag:(Tag)tag kind:(LoomSources::Kind)kind
{
  if (self = [super init]) {
    _tag = tag;
    _kind = kind;
    _scale = 1;
    if (kind == LoomSources::Kind::Pan) {
      _recognizers = @[ [[UIPanGestureRecognizer alloc] initWithTarget:self action:@selector(pan:)] ];
    } else if (kind == LoomSources::Kind::Pointer) {
      _recognizers = @[ [[UIHoverGestureRecognizer alloc] initWithTarget:self action:@selector(hover:)] ];
    } else {
      UILongPressGestureRecognizer *press = [[UILongPressGestureRecognizer alloc] initWithTarget:self
                                                                                          action:@selector(press:)];
      press.minimumPressDuration = 0;
      press.allowableMovement = CGFLOAT_MAX;
      _recognizers = @[
        [[UIPinchGestureRecognizer alloc] initWithTarget:self action:@selector(pinch:)],
        [[UIRotationGestureRecognizer alloc] initWithTarget:self action:@selector(rotate:)],
        press,
      ];
    }
    for (UIGestureRecognizer *recognizer in _recognizers) {
      recognizer.delegate = self;
      // Taps and the root touch handler still get the touches.
      recognizer.cancelsTouchesInView = kind == LoomSources::Kind::Pan;
      recognizer.delaysTouchesEnded = NO;
    }
  }
  return self;
}

- (UIView *)view
{
  return _recognizers.firstObject.view;
}

- (void)pan:(UIPanGestureRecognizer *)recognizer
{
  UIWindow *window = recognizer.view.window;
  UIView *reference = recognizer.view.superview ?: recognizer.view;
  if (recognizer.state == UIGestureRecognizerStateBegan) {
    // UIKit's translation starts where the pan was recognized; from the touch-down point the view stays
    // under the finger.
    const CGPoint at = [recognizer locationInView:window];
    _slop = [reference convertPoint:at fromView:window];
    const CGPoint down = [reference convertPoint:_down fromView:window];
    _slop.x -= down.x;
    _slop.y -= down.y;
    const CGPoint started = [recognizer translationInView:reference];
    _slop.x -= started.x;
    _slop.y -= started.y;
  }
  CGPoint translation = [recognizer translationInView:reference];
  translation.x += _slop.x;
  translation.y += _slop.y;
  switch (recognizer.state) {
    case UIGestureRecognizerStateBegan:
    case UIGestureRecognizerStateChanged: {
      // The translation and velocity of the fingers' centroid, so a two-finger drag is a pan too.
      const CGPoint velocity = [recognizer velocityInView:reference];
      loom_sources::panned(
          _tag, translation.x, translation.y, true, velocity.x, velocity.y, (int)recognizer.numberOfTouches);
      break;
    }
    default: {
      const CGPoint velocity = [recognizer velocityInView:reference];
      loom_sources::panned(_tag, translation.x, translation.y, false, velocity.x, velocity.y);
      break;
    }
  }
}

- (BOOL)active:(UIGestureRecognizer *)recognizer
{
  return recognizer.state == UIGestureRecognizerStateBegan || recognizer.state == UIGestureRecognizerStateChanged;
}

- (void)pinch:(UIPinchGestureRecognizer *)recognizer
{
  _scale = [self active:recognizer] ? recognizer.scale : 1;
  [self report:recognizer];
}

- (void)rotate:(UIRotationGestureRecognizer *)recognizer
{
  _rotation = [self active:recognizer] ? recognizer.rotation * 180 / M_PI : 0;
  [self report:recognizer];
}

- (void)press:(UILongPressGestureRecognizer *)recognizer
{
  _pressed = [self active:recognizer];
  [self report:recognizer];
}

- (void)report:(UIGestureRecognizer *)recognizer
{
  const CGPoint focal = [recognizer locationInView:recognizer.view];
  NSUInteger fingers = 0;
  for (UIGestureRecognizer *each in _recognizers) {
    if ([self active:each]) {
      fingers = MAX(fingers, each.numberOfTouches);
    }
  }
  loom_sources::gestured(_tag, _scale, _rotation, focal.x, focal.y, _pressed, (int)fingers);
}

- (void)hover:(UIHoverGestureRecognizer *)recognizer
{
  const CGPoint point = [recognizer locationInView:recognizer.view];
  loom_sources::pointed(_tag, point.x, point.y, [self active:recognizer]);
}

- (BOOL)gestureRecognizer:(UIGestureRecognizer *)gestureRecognizer shouldReceiveTouch:(UITouch *)touch
{
  if (_kind == LoomSources::Kind::Pan && gestureRecognizer.state == UIGestureRecognizerStatePossible) {
    if (gestureRecognizer.numberOfTouches == 0) {
      _downs = 0;
      _down = CGPointZero;
    }
    const CGPoint point = [touch locationInView:nil];
    _downs += 1;
    _down.x += (point.x - _down.x) / _downs;
    _down.y += (point.y - _down.y) / _downs;
  }
  return YES;
}

- (BOOL)gestureRecognizer:(UIGestureRecognizer *)gestureRecognizer
    shouldRecognizeSimultaneouslyWithGestureRecognizer:(UIGestureRecognizer *)other
{
  if (_kind != LoomSources::Kind::Pan) {
    return YES; // pinch, rotation and press together, and alongside everything else
  }
  // The root touch handler keeps receiving touches; scroll views keep their own pans.
  return ![other isKindOfClass:[UIPanGestureRecognizer class]] || ![other.view isKindOfClass:[UIScrollView class]];
}

@end

/** Follows the window's keyboard layout guide: its model frame jumps, its presentation animates; both are read. */
@interface RCTLoomKeyboardTracker : UIView
@end

@implementation RCTLoomKeyboardTracker {
  CADisplayLink *_link;
  double _shown;
  double _last;
}

- (void)report
{
  CALayer *layer = self.layer.presentationLayer ?: self.layer;
  double height = layer.bounds.size.height;
  if (@available(iOS 17.0, *)) {
  } else {
    // Before iOS 17 the guide rests on the safe area: that is no keyboard.
    if (height <= self.window.safeAreaInsets.bottom + 0.5) {
      height = 0;
    }
  }
  height = MAX(0, height);
  if (height > _shown) {
    _shown = height;
  }
  if (height == _last) {
    return;
  }
  _last = height;
  loom_sources::keyboard(height, _shown > 0 ? MIN(1.0, height / _shown) : 0);
}

- (void)tick:(CADisplayLink *)link
{
  [self report];
  CALayer *presentation = self.layer.presentationLayer;
  if (presentation == nil || CGRectEqualToRect(presentation.bounds, self.layer.bounds)) {
    [_link invalidate];
    _link = nil;
  }
}

- (void)follow
{
  [self report];
  if (_link == nil) {
    _link = [CADisplayLink displayLinkWithTarget:self selector:@selector(tick:)];
    [_link addToRunLoop:[NSRunLoop mainRunLoop] forMode:NSRunLoopCommonModes];
  }
}

- (void)setBounds:(CGRect)bounds
{
  [super setBounds:bounds];
  [self follow];
}

- (void)setCenter:(CGPoint)center
{
  [super setCenter:center];
  [self follow];
}

- (void)keyboardWillChange:(NSNotification *)note
{
  const CGRect end = [note.userInfo[UIKeyboardFrameEndUserInfoKey] CGRectValue];
  if (end.size.height > 0 && end.origin.y < UIScreen.mainScreen.bounds.size.height) {
    _shown = end.size.height;
  }
  [self follow];
}

- (void)stop
{
  [_link invalidate];
  _link = nil;
  [NSNotificationCenter.defaultCenter removeObserver:self];
  [self removeFromSuperview];
}

@end

@interface RCTLoomSpringLink : NSObject
@property (nonatomic, strong) CADisplayLink *link;
@end

@implementation RCTLoomSpringLink

- (void)tick:(CADisplayLink *)link
{
  if (!LoomSources::shared().stepSprings(link.targetTimestamp - link.timestamp)) {
    [link invalidate];
    self.link = nil;
  }
}

@end

static RCTLoomSpringLink *RCTLoomSprings;

/** Steps the release springs every frame until they settle. */
static void RCTLoomStartSprings(void)
{
  if (RCTLoomSprings == nil) {
    RCTLoomSprings = [RCTLoomSpringLink new];
  }
  if (RCTLoomSprings.link != nil) {
    return;
  }
  RCTLoomSprings.link = [CADisplayLink displayLinkWithTarget:RCTLoomSprings selector:@selector(tick:)];
  RCTLoomSprings.link.preferredFrameRateRange = CAFrameRateRangeMake(60, 120, 120);
  [RCTLoomSprings.link addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];
}

@interface RCTLoomSources : NSObject
@end

@implementation RCTLoomSources

static NSMutableDictionary<NSString *, RCTLoomPanTarget *> *RCTLoomPanTargets;

static NSString *RCTLoomTargetKey(Tag tag, LoomSources::Kind kind)
{
  return [NSString stringWithFormat:@"%d:%d", (int)tag, (int)kind];
}
static RCTLoomKeyboardTracker *RCTLoomKeyboard;

static UIWindow *RCTLoomKeyWindow(void)
{
  for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
    if (![scene isKindOfClass:[UIWindowScene class]]) {
      continue;
    }
    for (UIWindow *window in ((UIWindowScene *)scene).windows) {
      if (window.isKeyWindow) {
        return window;
      }
    }
  }
  return nil;
}

static void RCTLoomAttachPan(NSString *key, Tag tag, int attempt)
{
  RCTLoomPanTarget *target = RCTLoomPanTargets[key];
  if (target == nil || target.view != nil) {
    return;
  }
  UIView *view = [RCTLoomKeyWindow() viewWithTag:tag];
  if (view == nil) {
    // Attached while React creates the view: it is mounted within a few frames.
    if (attempt < 120) {
      dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 16 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
        RCTLoomAttachPan(key, tag, attempt + 1);
      });
    }
    return;
  }
  for (UIGestureRecognizer *recognizer in target.recognizers) {
    [view addGestureRecognizer:recognizer];
  }
}

/** The keyboard is tracked while something reads it (the source's demand). */
static BOOL RCTLoomKeyboardWanted;

static void RCTLoomStopKeyboard(void)
{
  RCTLoomKeyboardWanted = NO;
  [RCTLoomKeyboard stop];
  RCTLoomKeyboard = nil;
}

static void RCTLoomStartKeyboard(void)
{
  RCTLoomKeyboardWanted = YES;
  if (RCTLoomKeyboard != nil) {
    return;
  }
  UIWindow *window = RCTLoomKeyWindow();
  if (window == nil) {
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 100 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
      if (RCTLoomKeyboardWanted) {
        RCTLoomStartKeyboard();
      }
    });
    return;
  }
  RCTLoomKeyboard = [RCTLoomKeyboardTracker new];
  RCTLoomKeyboard.userInteractionEnabled = NO;
  RCTLoomKeyboard.alpha = 0; // not hidden: a hidden layer may skip the animation this reads
  RCTLoomKeyboard.translatesAutoresizingMaskIntoConstraints = NO;
  // The root view controller's view: UIKit lays it out as the keyboard moves (a window's own guide stays put).
  UIView *host = window.rootViewController.view ?: window;
  [host addSubview:RCTLoomKeyboard];
  UIKeyboardLayoutGuide *guide = host.keyboardLayoutGuide;
  if (@available(iOS 17.0, *)) {
    guide.usesBottomSafeArea = NO;
  }
  [NSLayoutConstraint activateConstraints:@[
    [RCTLoomKeyboard.leadingAnchor constraintEqualToAnchor:host.leadingAnchor],
    [RCTLoomKeyboard.widthAnchor constraintEqualToConstant:1],
    [RCTLoomKeyboard.topAnchor constraintEqualToAnchor:guide.topAnchor],
    [RCTLoomKeyboard.bottomAnchor constraintEqualToAnchor:host.bottomAnchor],
  ]];
  [NSNotificationCenter.defaultCenter addObserver:RCTLoomKeyboard
                                         selector:@selector(keyboardWillChange:)
                                             name:UIKeyboardWillChangeFrameNotification
                                           object:nil];
}

+ (void)load
{
  RCTLoomPanTargets = [NSMutableDictionary new];
  const auto attachRecognizers = [](Tag tag, LoomSources::Kind kind, bool attach) {
    dispatch_async(dispatch_get_main_queue(), ^{
      NSString *key = RCTLoomTargetKey(tag, kind);
      RCTLoomPanTarget *existing = RCTLoomPanTargets[key];
      if (!attach) {
        if (existing != nil) {
          for (UIGestureRecognizer *recognizer in existing.recognizers) {
            [recognizer.view removeGestureRecognizer:recognizer];
          }
          [RCTLoomPanTargets removeObjectForKey:key];
        }
        return;
      }
      if (existing == nil) {
        RCTLoomPanTargets[key] = [[RCTLoomPanTarget alloc] initWithTag:tag kind:kind];
      }
      RCTLoomAttachPan(key, tag, 0);
    });
  };
  for (const auto kind : {LoomSources::Pan, LoomSources::Gesture, LoomSources::Pointer}) {
    LoomSources::KindHooks hooks;
    hooks.attach = [attachRecognizers, kind](Tag tag, uint32_t) { attachRecognizers(tag, kind, true); };
    hooks.detach = [attachRecognizers, kind](Tag tag, uint32_t) { attachRecognizers(tag, kind, false); };
    LoomSources::shared().addKindHooks(kind, std::move(hooks));
  }
  LoomSources::setSpringDriver([] {
    dispatch_async(dispatch_get_main_queue(), ^{
      RCTLoomStartSprings();
    });
  });
  LoomSources::shared().addDemandHook(LoomSources::kKeyboardSource, [](bool wanted) {
    dispatch_async(dispatch_get_main_queue(), ^{
      wanted ? RCTLoomStartKeyboard() : RCTLoomStopKeyboard();
    });
  });
}

@end
#endif
