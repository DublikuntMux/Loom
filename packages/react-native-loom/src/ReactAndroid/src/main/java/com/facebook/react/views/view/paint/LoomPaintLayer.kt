/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.views.view.paint

import android.graphics.Canvas
import android.view.ViewGroup
import com.facebook.react.fabric.LoomPaintHost

/**
 * The `paint` state of one view: the frame pulled from C++ for the current draw and the renderer that draws its two
 * sections around the view's children. A view without a program has none of this.
 */
internal class LoomPaintLayer {
  @JvmField var frame = FloatArray(512)
  @JvmField var wantsTouch = false

  private val renderer = LoomPaintRenderer()
  private var total = 0
  private var above = 0
  private var unclipped = false

  fun attached() {
    unclipped = false
  }

  /** Pulls the frame and draws the section behind the children. */
  fun drawBelow(view: ViewGroup, canvas: Canvas) {
    total = LoomPaintRenderer.total(frame, LoomPaintHost.frame(view.id, this))
    if (total == 0) {
      return
    }
    above = LoomPaintRenderer.aboveStart(frame, total)
    if (!unclipped) {
      allowBleed(view)
    }
    drawSection(view, canvas, LoomPaintRenderer.HEADER, above)
  }

  /** Draws the section in front of the children from the frame `drawBelow` pulled. */
  fun drawAbove(view: ViewGroup, canvas: Canvas) {
    if (above < total) {
      drawSection(view, canvas, above, total)
    }
  }

  /** Draws `frame[from, to)` clipped to the view's box grown by the header's bleed. */
  private fun drawSection(view: ViewGroup, canvas: Canvas, from: Int, to: Int) {
    val density = view.resources.displayMetrics.density
    val token = canvas.save()
    canvas.clipRect(
        -LoomPaintRenderer.bleed(frame, LoomPaintRenderer.BLEED_L) * density,
        -LoomPaintRenderer.bleed(frame, LoomPaintRenderer.BLEED_T) * density,
        view.width + LoomPaintRenderer.bleed(frame, LoomPaintRenderer.BLEED_R) * density,
        view.height + LoomPaintRenderer.bleed(frame, LoomPaintRenderer.BLEED_B) * density,
    )
    renderer.draw(canvas, frame, total, from, to, density)
    canvas.restoreToCount(token)
  }

  /** The paint draws past the view's box: the view and its ancestors must not clip their children to theirs. */
  private fun allowBleed(view: ViewGroup) {
    val bleeds =
        LoomPaintRenderer.bleed(frame, LoomPaintRenderer.BLEED_T) > 0f ||
            LoomPaintRenderer.bleed(frame, LoomPaintRenderer.BLEED_R) > 0f ||
            LoomPaintRenderer.bleed(frame, LoomPaintRenderer.BLEED_B) > 0f ||
            LoomPaintRenderer.bleed(frame, LoomPaintRenderer.BLEED_L) > 0f
    if (!bleeds) {
      return
    }
    unclipped = true
    view.clipToPadding = false
    var parent = view.parent
    while (parent is ViewGroup) {
      if (parent.clipChildren) {
        parent.clipChildren = false
      }
      parent = parent.parent
    }
    view.postInvalidate()
  }
}
