/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#import "RCTLoomPaintHost.h"

#if LOOM_RENDERER

#import <CoreMotion/CoreMotion.h>
#import <ImageIO/ImageIO.h>
#import <objc/message.h>
#include <atomic>
#include <memory>
#import <QuartzCore/CAMetalLayer.h>
#import <QuartzCore/QuartzCore.h>

#import <react/renderer/loom/core/LoomPaint.h>
#import <react/renderer/loom/core/LoomSources.h>

#import "RCTLoomPaintRenderer.h"

using namespace facebook::react;

static const CGFloat kBelowZPosition = -1021; // above the background, border and outline layers, below the children
static const CGFloat kAboveZPosition = 1e7;
static const CGFloat kMaxDrawableSide = 8192;

@class RCTLoomPaintHost;

@interface RCTLoomPaintTouchObserver : UIGestureRecognizer <UIGestureRecognizerDelegate>
@property (nonatomic, assign) Tag tag;
@end

@implementation RCTLoomPaintTouchObserver {
  __weak UITouch *_touch;
}

- (instancetype)initWithTag:(Tag)tag
{
  if (self = [super initWithTarget:nil action:nil]) {
    _tag = tag;
    self.cancelsTouchesInView = NO;
    self.delaysTouchesBegan = NO;
    self.delaysTouchesEnded = NO;
    self.delegate = self;
  }
  return self;
}

- (void)report:(UITouch *)touch phase:(LoomPaint::TouchPhase)phase
{
  const CGPoint p = [touch locationInView:self.view];
  LoomPaint::shared().touched(_tag, phase, p.x, p.y, CACurrentMediaTime());
}

- (void)touchesBegan:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (_touch == nil) {
    _touch = touches.anyObject;
    [self report:_touch phase:LoomPaint::kDown];
  }
}

- (void)touchesMoved:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  if (_touch != nil && [touches containsObject:_touch]) {
    [self report:_touch phase:LoomPaint::kMove];
  }
}

- (void)finish:(NSSet<UITouch *> *)touches phase:(LoomPaint::TouchPhase)phase
{
  UITouch *touch = _touch;
  if (touch != nil && [touches containsObject:touch]) {
    [self report:touch phase:phase];
    _touch = nil;
  }
  if (_touch == nil) {
    self.state = UIGestureRecognizerStateFailed;
  }
}

- (void)touchesEnded:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  [self finish:touches phase:LoomPaint::kUp];
}

- (void)touchesCancelled:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event
{
  [self finish:touches phase:LoomPaint::kCancel];
}

- (void)reset
{
  _touch = nil;
}

- (BOOL)gestureRecognizer:(UIGestureRecognizer *)a shouldRecognizeSimultaneouslyWithGestureRecognizer:(UIGestureRecognizer *)b
{
  return YES;
}

- (BOOL)gestureRecognizer:(UIGestureRecognizer *)a shouldRequireFailureOfGestureRecognizer:(UIGestureRecognizer *)b
{
  return NO;
}

- (BOOL)gestureRecognizer:(UIGestureRecognizer *)a shouldBeRequiredToFailByGestureRecognizer:(UIGestureRecognizer *)b
{
  return NO;
}

@end

@implementation RCTLoomPaintHost {
  BOOL _hasBleed;
  __weak UIView *_view;
  Tag _tag;
  CAMetalLayer *_below;
  CAMetalLayer *_above;
  RCTLoomPaintTouchObserver *_touchObserver;
  std::vector<float> _frame;
  std::vector<float> _drawn;
  CGSize _lastSize;
  BOOL _sync;
  BOOL _retryScheduled;
  std::shared_ptr<std::atomic<int>> _inflight;
  dispatch_block_t _bleedChanged;
}

static NSMapTable<NSNumber *, RCTLoomPaintHost *> *RCTLoomPaintHosts;
static NSMutableSet<RCTLoomPaintHost *> *RCTLoomPaintPending;
static CADisplayLink *RCTLoomPaintLink;
static BOOL RCTLoomPaintFlushScheduled;

static UIWindow *RCTLoomPaintKeyWindow(void)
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

+ (void)load
{
  RCTLoomPaintHosts = [NSMapTable strongToWeakObjectsMapTable];
  RCTLoomPaintPending = [NSMutableSet new];
  LoomPaint::setInvalidator([](Tag tag) {
    dispatch_async(dispatch_get_main_queue(), ^{
      RCTLoomPaintHost *host = [RCTLoomPaintHosts objectForKey:@(tag)];
      if (host == nil) {
        // The program arrived after the view was mounted.
        UIView *view = [RCTLoomPaintKeyWindow() viewWithTag:tag];
        const SEL sync = NSSelectorFromString(@"loomPaintSync");
        if (view != nil && [view respondsToSelector:sync]) {
          ((void (*)(id, SEL))objc_msgSend)(view, sync);
        }
        return;
      }
      [host markDirty];
    });
  });
  LoomPaint::setClockDriver([] {
    dispatch_async(dispatch_get_main_queue(), ^{
      if (RCTLoomPaintLink == nil) {
        RCTLoomPaintLink = [CADisplayLink displayLinkWithTarget:[RCTLoomPaintHost class] selector:@selector(tick:)];
        [RCTLoomPaintLink addToRunLoop:[NSRunLoop mainRunLoop] forMode:NSRunLoopCommonModes];
      }
    });
  });
  LoomPaint::setMotionHandler([](bool on) {
    dispatch_async(dispatch_get_main_queue(), ^{
      [RCTLoomPaintHost setMotion:on];
    });
  });
  LoomPaint::setExportHandler([](std::vector<float> frame,
                                 int width,
                                 int height,
                                 double scale,
                                 std::string format,
                                 double quality,
                                 std::function<void(bool, std::string)> done) {
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      std::string result;
      const bool ok = [RCTLoomPaintHost exportFrame:frame width:width height:height scale:scale format:format quality:quality result:&result];
      done(ok, result);
    });
  });
  [[NSNotificationCenter defaultCenter] addObserverForName:UIApplicationDidReceiveMemoryWarningNotification
                                                    object:nil
                                                     queue:nil
                                                usingBlock:^(NSNotification *) {
                                                  [[RCTLoomPaintRenderer shared] trimCaches];
                                                }];
}

/**
 * Gravity direction (g, toward the ground in the device's axes), rotation rate (rad/s) and a shake impulse, as the
 * motion channels of `LoomPaint`. Updates run off the main thread and write native values directly.
 */
+ (void)setMotion:(BOOL)on
{
  static CMMotionManager *manager;
  static NSOperationQueue *queue;
  if (!on) {
    [manager stopDeviceMotionUpdates];
    return;
  }
  if (manager == nil) {
    manager = [CMMotionManager new];
    queue = [NSOperationQueue new];
    queue.name = @"LoomMotion";
    queue.maxConcurrentOperationCount = 1;
  }
  if (!manager.deviceMotionAvailable || manager.deviceMotionActive) {
    return;
  }
  manager.deviceMotionUpdateInterval = 1.0 / 60.0;
  __block double shake = 0;
  [manager startDeviceMotionUpdatesToQueue:queue
                               withHandler:^(CMDeviceMotion *motion, NSError *error) {
                                 if (motion == nil) {
                                   return;
                                 }
                                 auto &sources = LoomSources::shared();
                                 const auto write = [&](uint32_t channel, double value) {
                                   sources.signalSet(LoomPaint::kMotionSignal + channel, value);
                                 };
                                 write(0, motion.gravity.x);
                                 write(1, motion.gravity.y);
                                 write(2, motion.gravity.z);
                                 write(3, motion.rotationRate.x);
                                 write(4, motion.rotationRate.y);
                                 write(5, motion.rotationRate.z);
                                 const CMAcceleration a = motion.userAcceleration;
                                 const double magnitude = sqrt(a.x * a.x + a.y * a.y + a.z * a.z) * 9.80665;
                                 shake = MAX(shake * 0.94, magnitude / 12.0);
                                 write(6, shake);
                               }];
}

+ (void)tick:(CADisplayLink *)link
{
  std::vector<Tag> tags;
  LoomPaint::shared().animatingTags(tags);
  if (tags.empty()) {
    [RCTLoomPaintLink invalidate];
    RCTLoomPaintLink = nil;
    return;
  }
  for (Tag tag : tags) {
    [[RCTLoomPaintHosts objectForKey:@(tag)] renderNow];
  }
}

+ (void)flush
{
  RCTLoomPaintFlushScheduled = NO;
  NSSet *pending = [RCTLoomPaintPending copy];
  [RCTLoomPaintPending removeAllObjects];
  for (RCTLoomPaintHost *host in pending) {
    [host renderNow];
  }
}

+ (RCTLoomPaintHost *)syncHost:(RCTLoomPaintHost *)existing
                       forView:(UIView *)view
                           tag:(NSInteger)tag
                  bleedChanged:(dispatch_block_t)bleedChanged
{
  if (!LoomPaint::shared().has((Tag)tag)) {
    [existing detach];
    return nil;
  }
  RCTLoomPaintHost *host = existing;
  if (host == nil || host->_tag != (Tag)tag) {
    [host detach];
    [[RCTLoomPaintRenderer shared] prewarm];
    host = [[RCTLoomPaintHost alloc] initWithView:view tag:(Tag)tag];
    host->_bleedChanged = [bleedChanged copy];
    [RCTLoomPaintHosts setObject:host forKey:@(tag)];
  }
  [host markDirty];
  return host;
}

- (instancetype)initWithView:(UIView *)view tag:(Tag)tag
{
  if (self = [super init]) {
    _view = view;
    _tag = tag;
    _sync = YES;
    _inflight = std::make_shared<std::atomic<int>>(0);
  }
  return self;
}

- (void)dealloc
{
  [_below removeFromSuperlayer];
  [_above removeFromSuperlayer];
}

- (void)detach
{
  [RCTLoomPaintHosts removeObjectForKey:@(_tag)];
  [RCTLoomPaintPending removeObject:self];
  [_below removeFromSuperlayer];
  [_above removeFromSuperlayer];
  _below = nil;
  _above = nil;
  if (_touchObserver != nil) {
    [_touchObserver.view removeGestureRecognizer:_touchObserver];
    _touchObserver = nil;
  }
  _tag = 0;
  _bleedChanged = nil;
}

- (void)markDirty
{
  if (_view == nil || _tag == 0) {
    return;
  }
  [RCTLoomPaintPending addObject:self];
  if (!RCTLoomPaintFlushScheduled) {
    RCTLoomPaintFlushScheduled = YES;
    dispatch_async(dispatch_get_main_queue(), ^{
      [RCTLoomPaintHost flush];
    });
  }
}

- (void)viewDidLayout
{
  if (_view.window != nil && !CGSizeEqualToSize(_lastSize, _view.bounds.size)) {
    _sync = YES;
    [self renderNow];
  }
}

- (CAMetalLayer *)makeLayerZ:(CGFloat)z
{
  RCTLoomPaintRenderer *renderer = [RCTLoomPaintRenderer shared];
  CAMetalLayer *layer = [CAMetalLayer layer];
  layer.device = renderer.device;
  layer.pixelFormat = MTLPixelFormatBGRA8Unorm;
  layer.opaque = NO;
  layer.framebufferOnly = YES;
  layer.maximumDrawableCount = 2;
  layer.zPosition = z;
  layer.delegate = nil;
  layer.actions = @{@"contents": [NSNull null], @"onOrderIn": [NSNull null]};
  return layer;
}

- (void)updateTouch
{
  UIView *view = _view;
  const bool wants = LoomPaint::shared().wantsTouch(_tag);
  if (wants && _touchObserver == nil) {
    _touchObserver = [[RCTLoomPaintTouchObserver alloc] initWithTag:_tag];
    [view addGestureRecognizer:_touchObserver];
  } else if (!wants && _touchObserver != nil) {
    [view removeGestureRecognizer:_touchObserver];
    _touchObserver = nil;
  }
}

- (void)renderNow
{
  UIView *view = _view;
  RCTLoomPaintRenderer *renderer = [RCTLoomPaintRenderer shared];
  if (view == nil || _tag == 0 || renderer == nil) {
    return;
  }
  [RCTLoomPaintPending removeObject:self];
  [self updateTouch];
  if (view.window == nil) {
    return;
  }
  if (!LoomPaint::shared().frameFor(_tag, CACurrentMediaTime(), _frame, view.bounds.size.width, view.bounds.size.height)) {
    [_below removeFromSuperlayer];
    [_above removeFromSuperlayer];
    return;
  }
  RCTLoomPaintHeader head;
  if (!RCTLoomPaintReadHeader(_frame.data(), _frame.size(), &head)) {
    return;
  }
  const CGFloat scale = view.traitCollection.displayScale;
  const BOOL hasBleed = head.bleedTop > 0 || head.bleedRight > 0 || head.bleedBottom > 0 || head.bleedLeft > 0;
  if (hasBleed != _hasBleed) {
    _hasBleed = hasBleed;
    if (_bleedChanged != nil) {
      _bleedChanged();
    }
  }
  const CGSize size = view.bounds.size;
  const CGRect rect = CGRectMake(-head.bleedLeft, -head.bleedTop, size.width + head.bleedLeft + head.bleedRight, size.height + head.bleedTop + head.bleedBottom);
  CGSize pixels = CGSizeMake(MIN(ceil(rect.size.width * scale), kMaxDrawableSide), MIN(ceil(rect.size.height * scale), kMaxDrawableSide));
  const bool resized = !CGSizeEqualToSize(_lastSize, size) || !CGSizeEqualToSize(_below.bounds.size, rect.size);
  _lastSize = size;
  const bool hasBelow = head.aboveStart > (size_t)LoomPaint::kHeader;
  const bool hasAbove = head.total > head.aboveStart;
  if (pixels.width < 1 || pixels.height < 1) {
    return;
  }
  if (!_sync && !resized && _frame == _drawn) {
    return;
  }
  const bool sync = _sync || resized;
  _sync = NO;
  _drawn = _frame;
  [self renderSection:0 wanted:hasBelow layer:&_below z:kBelowZPosition rect:rect pixels:pixels scale:scale sync:sync renderer:renderer];
  [self renderSection:1 wanted:hasAbove layer:&_above z:kAboveZPosition rect:rect pixels:pixels scale:scale sync:sync renderer:renderer];
}

- (void)renderSection:(int)section
               wanted:(BOOL)wanted
                layer:(CAMetalLayer *__strong *)slot
                    z:(CGFloat)z
                 rect:(CGRect)rect
               pixels:(CGSize)pixels
                scale:(CGFloat)scale
                 sync:(BOOL)sync
             renderer:(RCTLoomPaintRenderer *)renderer
{
  UIView *view = _view;
  CAMetalLayer *layer = *slot;
  if (!wanted) {
    [layer removeFromSuperlayer];
    *slot = nil;
    return;
  }
  if (layer == nil) {
    layer = [self makeLayerZ:z];
    *slot = layer;
  }
  if (layer.superlayer != view.layer) {
    [view.layer addSublayer:layer];
  }
  // Inside a UIView animation of the view's size, the layer follows it with the same timing.
  CABasicAnimation *follow = (CABasicAnimation *)[view.layer animationForKey:@"bounds.size"];
  [CATransaction begin];
  if ([follow isKindOfClass:[CABasicAnimation class]]) {
    [CATransaction setDisableActions:NO];
    [CATransaction setAnimationDuration:follow.duration];
    [CATransaction setAnimationTimingFunction:follow.timingFunction];
  } else {
    [CATransaction setDisableActions:YES];
  }
  layer.frame = rect;
  [CATransaction commit];
  layer.contentsScale = scale;
  if (!CGSizeEqualToSize(layer.drawableSize, pixels)) {
    layer.drawableSize = pixels;
  }
  // The GPU may fall behind; queued frames cost memory and block nextDrawable, so a frame is skipped and retried instead.
  if (_inflight->load(std::memory_order_relaxed) >= 4) {
    _drawn.clear();
    _sync = _sync || sync;
    if (!_retryScheduled) {
      _retryScheduled = YES;
      dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 16 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
        self->_retryScheduled = NO;
        [self markDirty];
      });
    }
    return;
  }
  layer.presentsWithTransaction = sync;
  id<CAMetalDrawable> drawable = [layer nextDrawable];
  if (drawable == nil) {
    return;
  }
  id<MTLCommandBuffer> cb = [renderer.queue commandBuffer];
  const BOOL ok = [renderer encodeFrame:_frame.data() count:_frame.size() section:section scale:(float)scale clear:YES texture:drawable.texture commandBuffer:cb];
  if (!ok) {
    return;
  }
  std::shared_ptr<std::atomic<int>> inflight = _inflight;
  inflight->fetch_add(1, std::memory_order_relaxed);
  [cb addCompletedHandler:^(id<MTLCommandBuffer>) {
    inflight->fetch_sub(1, std::memory_order_relaxed);
  }];
  if (sync) {
    [cb commit];
    [cb waitUntilScheduled];
    [drawable present];
  } else {
    [cb presentDrawable:drawable];
    [cb commit];
  }
}

#pragma mark - Export

+ (BOOL)exportFrame:(const std::vector<float> &)frame
              width:(int)width
             height:(int)height
              scale:(double)scale
             format:(const std::string &)format
            quality:(double)quality
             result:(std::string *)result
{
  RCTLoomPaintRenderer *renderer = [RCTLoomPaintRenderer shared];
  RCTLoomPaintHeader head;
  if (renderer == nil || !RCTLoomPaintReadHeader(frame.data(), frame.size(), &head)) {
    *result = "paint: invalid frame";
    return NO;
  }
  const double w = ceil((width + head.bleedLeft + head.bleedRight) * scale);
  const double h = ceil((height + head.bleedTop + head.bleedBottom) * scale);
  if (!(w >= 1) || !(h >= 1) || w > 16384 || h > 16384) {
    *result = "paint: image size out of range";
    return NO;
  }
  const NSUInteger tw = (NSUInteger)w, th = (NSUInteger)h;
  MTLTextureDescriptor *td = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatBGRA8Unorm width:tw height:th mipmapped:NO];
  td.usage = MTLTextureUsageRenderTarget | MTLTextureUsageShaderRead;
  td.storageMode = MTLStorageModeShared;
  id<MTLTexture> texture = [renderer.device newTextureWithDescriptor:td];
  if (texture == nil) {
    *result = "paint: could not allocate the image";
    return NO;
  }
  id<MTLCommandBuffer> cb = [renderer.queue commandBuffer];
  BOOL ok = [renderer encodeFrame:frame.data() count:frame.size() section:0 scale:(float)scale clear:YES texture:texture commandBuffer:cb];
  if (ok && head.total > head.aboveStart) {
    ok = [renderer encodeFrame:frame.data() count:frame.size() section:1 scale:(float)scale clear:NO texture:texture commandBuffer:cb];
  }
  if (!ok) {
    *result = "paint: invalid frame";
    return NO;
  }
  [cb commit];
  [cb waitUntilCompleted];
  NSMutableData *pixels = [NSMutableData dataWithLength:tw * th * 4];
  [texture getBytes:pixels.mutableBytes bytesPerRow:tw * 4 fromRegion:MTLRegionMake2D(0, 0, tw, th) mipmapLevel:0];

  const bool jpeg = format == "jpeg";
  CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
  CGContextRef ctx = CGBitmapContextCreate(pixels.mutableBytes, tw, th, 8, tw * 4, space, (CGBitmapInfo)kCGImageAlphaPremultipliedFirst | kCGBitmapByteOrder32Little);
  if (jpeg) {
    // JPEG has no alpha: the image is flattened over white.
    CGContextSetBlendMode(ctx, kCGBlendModeDestinationOver);
    CGContextSetFillColorWithColor(ctx, UIColor.whiteColor.CGColor);
    CGContextFillRect(ctx, CGRectMake(0, 0, tw, th));
  }
  CGImageRef image = CGBitmapContextCreateImage(ctx);
  CGContextRelease(ctx);
  CGColorSpaceRelease(space);

  NSURL *dir = [[[NSFileManager defaultManager] URLsForDirectory:NSCachesDirectory inDomains:NSUserDomainMask].firstObject URLByAppendingPathComponent:@"loom-paint"];
  [[NSFileManager defaultManager] createDirectoryAtURL:dir withIntermediateDirectories:YES attributes:nil error:nil];
  NSURL *url = [dir URLByAppendingPathComponent:[NSString stringWithFormat:@"%@.%@", NSUUID.UUID.UUIDString, jpeg ? @"jpg" : @"png"]];
  CGImageDestinationRef dest = CGImageDestinationCreateWithURL((__bridge CFURLRef)url, jpeg ? CFSTR("public.jpeg") : CFSTR("public.png"), 1, NULL);
  BOOL written = NO;
  if (dest != NULL && image != NULL) {
    NSDictionary *options = jpeg ? @{(__bridge NSString *)kCGImageDestinationLossyCompressionQuality : @(MIN(1.0, MAX(0.0, quality)))} : nil;
    CGImageDestinationAddImage(dest, image, (__bridge CFDictionaryRef)options);
    written = CGImageDestinationFinalize(dest);
  }
  if (dest != NULL) {
    CFRelease(dest);
  }
  if (image != NULL) {
    CGImageRelease(image);
  }
  if (!written) {
    *result = "paint: could not write the image";
    return NO;
  }
  *result = url.absoluteString.UTF8String;
  return YES;
}

@end

#else

@implementation RCTLoomPaintHost
+ (RCTLoomPaintHost *)syncHost:(RCTLoomPaintHost *)existing
                       forView:(UIView *)view
                           tag:(NSInteger)tag
                  bleedChanged:(dispatch_block_t)bleedChanged
{
  return nil;
}
- (void)viewDidLayout
{
}
- (void)detach
{
}
@end

#endif
