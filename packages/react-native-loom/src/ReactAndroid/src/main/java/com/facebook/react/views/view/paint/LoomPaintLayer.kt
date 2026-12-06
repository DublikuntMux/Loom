/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.views.view.paint

import android.graphics.Canvas
import android.graphics.RenderNode
import android.os.Build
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
  private var staticBelow = 0
  private var staticAbove = 0
  private val belowCache = StaticSection()
  private val aboveCache = StaticSection()

  fun attached() {
    unclipped = false
  }

  /** Pulls the frame and draws the section behind the children. */
  fun drawBelow(view: ViewGroup, canvas: Canvas) {
    total = LoomPaintRenderer.total(frame, LoomPaintHost.frame(view, this))
    if (total == 0) {
      return
    }
    above = LoomPaintRenderer.aboveStart(frame, total)
    staticBelow = clampEnd(frame[7], LoomPaintRenderer.HEADER, above)
    staticAbove = clampEnd(frame[8], above, total)
    if (!unclipped) {
      allowBleed(view)
    }
    drawSection(view, canvas, LoomPaintRenderer.HEADER, above, staticBelow, belowCache)
  }

  /** Draws the section in front of the children from the frame `drawBelow` pulled. */
  fun drawAbove(view: ViewGroup, canvas: Canvas) {
    if (above < total) {
      drawSection(view, canvas, above, total, staticAbove, aboveCache)
    }
  }

  private fun clampEnd(end: Float, from: Int, to: Int): Int = if (end >= from && end <= to) end.toInt() else from

  /**
   * Draws `frame[from, to)` clipped to the view's box grown by the header's bleed. The leading ops up to `staticEnd`
   * never change while the program does, so with a program that also has moving ops they are recorded once into a
   * render node and replayed, which leaves only the moving ops to turn into draw calls each frame.
   */
  private fun drawSection(view: ViewGroup, canvas: Canvas, from: Int, to: Int, staticEnd: Int, cache: StaticSection) {
    val density = view.resources.displayMetrics.density
    val left = LoomPaintRenderer.bleed(frame, LoomPaintRenderer.BLEED_L) * density
    val top = LoomPaintRenderer.bleed(frame, LoomPaintRenderer.BLEED_T) * density
    val right = LoomPaintRenderer.bleed(frame, LoomPaintRenderer.BLEED_R) * density
    val bottom = LoomPaintRenderer.bleed(frame, LoomPaintRenderer.BLEED_B) * density
    val token = canvas.save()
    canvas.clipRect(-left, -top, view.width + right, view.height + bottom)
    var drawnFrom = from
    if (staticEnd > from && staticEnd < total && canvas.isHardwareAccelerated && Build.VERSION.SDK_INT >= 29) {
      val w = Math.ceil((view.width + left + right).toDouble()).toInt()
      val h = Math.ceil((view.height + top + bottom).toDouble()).toInt()
      if (w > 0 && h > 0) {
        val program = frame[9]
        if (!cache.matches(program, from, staticEnd, w, h, density, left, top)) {
          val node = cache.node ?: RenderNode("loom-paint-static").also { cache.node = it }
          node.setPosition(0, 0, w, h)
          val rec = node.beginRecording(w, h)
          rec.translate(left, top)
          renderer.draw(rec, frame, total, from, staticEnd, density)
          node.endRecording()
          cache.remember(program, from, staticEnd, w, h, density, left, top)
        }
        canvas.save()
        canvas.translate(-left, -top)
        canvas.drawRenderNode(cache.node!!)
        canvas.restore()
        drawnFrom = staticEnd
      }
    }
    renderer.draw(canvas, frame, total, drawnFrom, to, density)
    canvas.restoreToCount(token)
  }

  /** What a recorded static run was drawn for; it is drawn again when any of it differs. */
  private class StaticSection {
    var node: RenderNode? = null
    private var program = -1f
    private var from = -1
    private var end = -1
    private var w = 0
    private var h = 0
    private var density = 0f
    private var left = 0f
    private var top = 0f

    fun matches(program: Float, from: Int, end: Int, w: Int, h: Int, density: Float, left: Float, top: Float) =
        node != null && this.program == program && this.from == from && this.end == end && this.w == w && this.h == h &&
            this.density == density && this.left == left && this.top == top

    fun remember(program: Float, from: Int, end: Int, w: Int, h: Int, density: Float, left: Float, top: Float) {
      this.program = program
      this.from = from
      this.end = end
      this.w = w
      this.h = h
      this.density = density
      this.left = left
      this.top = top
    }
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
