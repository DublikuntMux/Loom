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

/**
 * The deep link that launched the app: the launch key when no explicit key is set. RCTInstance reads
 * `UIApplicationLaunchOptionsURLKey`; scene-based apps call this from
 * `scene:willConnectToSession:options:` with `connectionOptions.URLContexts.anyObject.URL`.
 */
+ (void)loomSetSnapshotLaunchURL:(nullable NSURL *)url;

/**
 * Names the app's variant (a theme, a plan): snapshots are kept per variant. Called before the first
 * surface it applies to this launch; called later it is saved for the next launch's replay and a
 * capture records it. It wins over `LoomSnapshot.setVariant` from JavaScript. Keep the number of
 * distinct keys small.
 */
+ (void)loomSetSnapshotVariant:(NSString *)variant;

/** Deletes every stored snapshot (a logout, or content the app knows changed). */
+ (void)loomClearSnapshots;

@end

NS_ASSUME_NONNULL_END
