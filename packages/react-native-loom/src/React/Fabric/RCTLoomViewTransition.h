/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#import <UIKit/UIKit.h>

typedef UIView *_Nullable (^RCTLoomViewForTag)(NSInteger tag);

/** Installs the `<ViewTransition>` animator; `lookup` finds a mounted component view by tag (UI thread). */
void RCTLoomInstallViewTransitions(RCTLoomViewForTag _Nonnull lookup);
