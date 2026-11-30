/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.views.view

import androidx.annotation.UiThread

/**
 * Loom: marks a stretch of UI-thread work that writes views with no draw in between (a mount batch,
 * an animation frame). Containers forward one invalidation per batch to their parent
 * ([ReactViewGroup.onDescendantInvalidated]). Nests; UI thread only.
 */
public object LoomInvalidationBatch {
  /** The id of the batch in progress, or 0 outside one. */
  @JvmStatic
  public var current: Int = 0
    private set

  private var depth = 0
  private var next = 0

  @UiThread
  @JvmStatic
  public fun begin() {
    if (depth++ == 0) {
      next = if (next == Int.MAX_VALUE) 1 else next + 1
      current = next
    }
  }

  @UiThread
  @JvmStatic
  public fun end() {
    if (--depth == 0) {
      current = 0
    }
  }

  @UiThread
  public inline fun <T> run(block: () -> T): T {
    begin()
    try {
      return block()
    } finally {
      end()
    }
  }
}
