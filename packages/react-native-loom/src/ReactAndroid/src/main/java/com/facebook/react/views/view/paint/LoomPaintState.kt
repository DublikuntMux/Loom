/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.views.view.paint

import android.graphics.Canvas
import android.os.Build
import android.view.View
import com.facebook.react.fabric.LoomPaintHost

/** A view that draws a `paint` and `warp`: C++ and the frame loop reach it through these. */
public interface LoomPaintView {
  public val loomPaintState: LoomPaintState

  public fun loomPaintChanged() {
    loomPaintState.changed()
  }

  public fun loomWarpFrame() {
    loomPaintState.warpFrame()
  }
}

/** The `paint` and `warp` state of one view, shared by every view class that supports them. */
public class LoomPaintState(private val view: View) {
  private var layer: LoomPaintLayer? = null
  private var warp: LoomWarpEffect? = null
  private var warpTouch = false

  public val painting: Boolean
    get() = layer != null

  public fun reset() {
    layer = null
  }

  /** C++ changed the view's `paint`: adds or drops its draw state and redraws. */
  public fun changed() {
    warpFrame()
    val id = view.id
    if (!LoomPaintHost.has(id)) {
      if (layer != null) {
        layer = null
        LoomPaintHost.untrack(view)
        view.invalidate()
      }
      // A warp alone has no draw state, but may read the touch.
      val wantsWarpTouch = LoomPaintHost.hasWarp(id) && LoomPaintHost.wantsTouch(id)
      if (wantsWarpTouch != warpTouch) {
        warpTouch = wantsWarpTouch
        LoomPaintHost.setWantsTouch(view, wantsWarpTouch)
      }
      return
    }
    var current = layer
    if (current == null) {
      current = LoomPaintLayer()
      layer = current
      LoomPaintHost.track(view)
      view.setWillNotDraw(false)
    }
    val wants = LoomPaintHost.wantsTouch(id)
    if (wants != current.wantsTouch) {
      current.wantsTouch = wants
      LoomPaintHost.setWantsTouch(view, wants)
    }
    view.invalidate()
  }

  /** Writes this frame's `warp` values into the shader, or drops the effect when the prop is gone. */
  public fun warpFrame() {
    if (Build.VERSION.SDK_INT < 33) {
      return
    }
    if (!LoomPaintHost.hasWarp(view.id)) {
      if (warp != null) {
        warp = null
        view.setRenderEffect(null)
      }
      return
    }
    var effect = warp
    if (effect == null) {
      effect = LoomWarpEffect()
      warp = effect
    }
    effect.update(view)
  }

  /** A scale transform on this view or an ancestor changed: the static texture may need another resolution. */
  public fun scaleChanged() {
    if (layer != null) {
      view.invalidate()
    }
  }

  public fun sized() {
    if (LoomPaintHost.seen) {
      warpFrame()
    }
  }

  public fun attached() {
    if (!LoomPaintHost.seen) {
      return
    }
    val current = layer
    if (current != null) {
      current.attached()
    } else if (LoomPaintHost.has(view.id) || LoomPaintHost.hasWarp(view.id)) {
      changed()
    }
  }

  public fun detached() {
    if (layer != null || warpTouch) {
      layer = null
      warpTouch = false
      LoomPaintHost.untrack(view)
    }
  }

  /** Draws the section behind the view's content; false when it has no paint. `scrolls`: pinned to a scrolled view's box. */
  public fun drawBelow(canvas: Canvas, scrolls: Boolean = false): Boolean {
    val current = layer ?: return false
    val token = canvas.save()
    if (scrolls) {
      canvas.translate(view.scrollX.toFloat(), view.scrollY.toFloat())
    }
    current.drawBelow(view, canvas)
    canvas.restoreToCount(token)
    return true
  }

  public fun drawAbove(canvas: Canvas, scrolls: Boolean = false) {
    val current = layer ?: return
    val token = canvas.save()
    if (scrolls) {
      canvas.translate(view.scrollX.toFloat(), view.scrollY.toFloat())
    }
    current.drawAbove(view, canvas)
    canvas.restoreToCount(token)
  }
}
