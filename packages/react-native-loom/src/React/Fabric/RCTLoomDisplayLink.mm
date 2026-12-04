/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// The iOS display link of `LoomDisplayLink` (the frame monitor, `transition` styles): runs only while one of them
// has work.

#import <QuartzCore/QuartzCore.h>
#import <UIKit/UIKit.h>

#import <react/renderer/runtimescheduler/LoomFrameMonitor.h>

using namespace facebook::react;

@interface RCTLoomDisplayLink : NSObject
@end

@implementation RCTLoomDisplayLink {
  CADisplayLink *_link;
}

static RCTLoomDisplayLink *sharedLink;

static void RCTLoomDisplayLinkRun(bool run)
{
  dispatch_block_t apply = ^{
    if (sharedLink == nil) {
      sharedLink = [RCTLoomDisplayLink new];
    }
    [sharedLink setRunning:run];
  };
  if ([NSThread isMainThread]) {
    apply();
  } else {
    dispatch_async(dispatch_get_main_queue(), apply);
  }
}

+ (void)load
{
  LoomDisplayLink::setDriver(&RCTLoomDisplayLinkRun);
  dispatch_async(dispatch_get_main_queue(), ^{
    LoomFramePhase::markUIThread();
  });
}

- (void)setRunning:(bool)run
{
  if (run && _link == nil) {
    LoomFramePhase::markUIThread();
    _link = [CADisplayLink displayLinkWithTarget:self selector:@selector(tick:)];
    [_link addToRunLoop:[NSRunLoop mainRunLoop] forMode:NSRunLoopCommonModes];
  } else if (!run && _link != nil) {
    [_link invalidate];
    _link = nil;
  }
}

- (void)tick:(CADisplayLink *)link
{
  LoomDisplayLink::tick(link.timestamp);
}

@end
