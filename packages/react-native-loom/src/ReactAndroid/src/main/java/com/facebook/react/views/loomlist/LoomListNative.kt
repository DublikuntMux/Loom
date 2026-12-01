/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.views.loomlist

/**
 * The host's way to the list core (jni/react/fabric/LoomListJni.cpp). Every call stores into the list's inbox and queues
 * at most one worker step; none of them blocks or touches JS.
 */
internal object LoomListNative {
  /**
   * The scroll offset (dip, the native offset in content coordinates), the velocity (dip per second) and whether a
   * finger is dragging the list (it is never at rest then, even when the finger is held still).
   */
  @JvmStatic external fun publish(tag: Int, offset: Double, velocity: Double, touching: Boolean)

  /** Drag: phase 1 begin (with the row's view tag), 2 move (centre in content dip), 3 end, 4 cancel. */
  @JvmStatic external fun publishDrag(tag: Int, phase: Int, rowTag: Int, center: Double)

  /** A tap or long press, at a point in content dip (the worker finds the pressable node, plan 7.2 item 3). */
  @JvmStatic external fun publishPress(tag: Int, x: Float, y: Float, longPress: Boolean)

  /** A completed pull-to-refresh; the core emits the list's `refresh` event (plan 6.4). */
  @JvmStatic external fun publishRefresh(tag: Int)

  /** The measured cost of applying one op of each kind, in microseconds (plan 8.1). */
  @JvmStatic external fun publishCosts(tag: Int, create: Float, patch: Float, attach: Float)

  /** The per-frame UI apply budget in microseconds, scaled by the display's refresh rate (plan 8.1). */
  @JvmStatic external fun publishBudget(tag: Int, microseconds: Int)
}
