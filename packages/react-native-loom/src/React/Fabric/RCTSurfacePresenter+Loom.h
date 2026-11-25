/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#import <Foundation/Foundation.h>

#import "RCTSurfacePresenter.h"

NS_ASSUME_NONNULL_BEGIN

@interface RCTSurfacePresenter (Loom)

/**
 * Names this launch for first-screen snapshots (for example the route a deep link opens), so each
 * launch screen keeps its own snapshot. Call it before the first surface starts, for instance in
 * `application:didFinishLaunchingWithOptions:`. Without it the `LoomSnapshotLaunchKey` user default
 * is used, else one shared route.
 */
+ (void)loomSetSnapshotLaunchKey:(nullable NSString *)launchKey;

@end

NS_ASSUME_NONNULL_END
