/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The device conditions `when` entries can name (`colorScheme`, `reduceMotion`) and the window's safe area insets
// (`env(safe-area-inset-*)`), kept current for Loom.

#import <UIKit/UIKit.h>

#import <React/RCTConstants.h>

#if LOOM_RENDERER
#import <react/renderer/loom/core/LoomInteraction.h>

using namespace facebook::react;

@interface RCTLoomMedia : NSObject
@end

/** A zero-size view in the key window: UIKit tells it when the window's safe area changes (rotation, split view). */
@interface RCTLoomSafeAreaTracker : UIView
@end

@implementation RCTLoomSafeAreaTracker

- (void)report
{
  UIWindow *window = self.window;
  if (window == nil) {
    return;
  }
  const UIEdgeInsets insets = window.safeAreaInsets;
  loom_interaction::setSafeArea(insets.top, insets.right, insets.bottom, insets.left);
}

- (void)didMoveToWindow
{
  [super didMoveToWindow];
  [self report];
}

- (void)safeAreaInsetsDidChange
{
  [super safeAreaInsetsDidChange];
  [self report];
}

@end

@implementation RCTLoomMedia

static RCTLoomSafeAreaTracker *RCTLoomSafeArea;

static void RCTLoomTrackSafeArea(UIWindow *window)
{
  if (window == nil || RCTLoomSafeArea.window == window) {
    return;
  }
  if (RCTLoomSafeArea == nil) {
    RCTLoomSafeArea = [[RCTLoomSafeAreaTracker alloc] initWithFrame:CGRectZero];
    RCTLoomSafeArea.userInteractionEnabled = NO;
    RCTLoomSafeArea.alpha = 0; // not hidden: UIKit may skip safe area updates for a hidden view
  }
  [window addSubview:RCTLoomSafeArea];
}

static UIWindow *RCTLoomMediaKeyWindow(void)
{
  for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
    if ([scene isKindOfClass:[UIWindowScene class]]) {
      for (UIWindow *window in ((UIWindowScene *)scene).windows) {
        if (window.isKeyWindow) {
          return window;
        }
      }
    }
  }
  return nil;
}

static void RCTLoomMediaPublish(UITraitCollection *traits)
{
  if (traits == nil) {
    traits = UIScreen.mainScreen.traitCollection;
  }
  LoomMediaState state;
  state.colorScheme = traits.userInterfaceStyle == UIUserInterfaceStyleDark ? 2 : 1;
  state.reduceMotion = UIAccessibilityIsReduceMotionEnabled();
  loom_interaction::setMedia(state);
}

+ (void)load
{
  dispatch_async(dispatch_get_main_queue(), ^{
    RCTLoomMediaPublish(nil);
    RCTLoomTrackSafeArea(RCTLoomMediaKeyWindow());
    NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
    [center addObserverForName:UIWindowDidBecomeKeyNotification
                        object:nil
                         queue:nil
                    usingBlock:^(NSNotification *note) {
                      RCTLoomTrackSafeArea([note.object isKindOfClass:[UIWindow class]] ? note.object : nil);
                    }];
    [center addObserverForName:RCTUserInterfaceStyleDidChangeNotification
                        object:nil
                         queue:nil
                    usingBlock:^(NSNotification *note) {
                      id traits = note.userInfo[RCTUserInterfaceStyleDidChangeNotificationTraitCollectionKey];
                      RCTLoomMediaPublish([traits isKindOfClass:[UITraitCollection class]] ? traits : nil);
                    }];
    [center addObserverForName:UIAccessibilityReduceMotionStatusDidChangeNotification
                        object:nil
                         queue:nil
                    usingBlock:^(NSNotification *) {
                      RCTLoomMediaPublish(nil);
                    }];
    [center addObserverForName:UIApplicationDidBecomeActiveNotification
                        object:nil
                         queue:nil
                    usingBlock:^(NSNotification *) {
                      RCTLoomMediaPublish(nil);
                    }];
  });
}

@end
#endif
