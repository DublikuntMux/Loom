/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.views.view.paint

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.PorterDuff
import android.graphics.RectF
import android.graphics.PorterDuffColorFilter
import android.graphics.PorterDuffXfermode
import android.view.View

/**
 * `warp.curl`: the view drawn once into a bitmap, then bent over a cylinder as a mesh, with its back, lighting and a
 * shadow. The bitmap is redrawn only when the view's content changes, so moving the fold costs a few hundred vertices.
 * Works on every Android version.
 */
internal class LoomCurl(private val view: View) {
  private var fold = 0f
  private var radius = 18f
  private var angle = 0f
  private var light = 1f
  private var shadow = 1f
  private var bitmap: Bitmap? = null
  private var dirty = true
  private var cols = 0
  private var verts = FloatArray(0)
  private var colors = IntArray(0)
  private var strip = FloatArray(0)
  private var stripColors = IntArray(0)
  private val matrix = Matrix()
  private val inverse = Matrix()
  private val bitmapPaint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
  private val bounds = RectF()
  private val plainPaint = Paint()
  private val maskPaint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG).apply { xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_IN) }
  private val shadowPaint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)

  /** `[kind, fold, radius, angle, light, shadow, ...]` from C++; true when the picture changes. */
  fun update(values: FloatArray): Boolean {
    val changed = fold != values[1] || radius != values[2] || angle != values[3] || light != values[4] || shadow != values[5]
    fold = values[1]
    radius = values[2]
    angle = values[3]
    light = values[4]
    shadow = values[5]
    return changed
  }

  fun contentChanged() {
    dirty = true
  }

  fun release() {
    bitmap?.recycle()
    bitmap = null
    dirty = true
  }

  fun draw(canvas: Canvas, content: (Canvas) -> Unit) {
    val w = view.width
    val h = view.height
    if (w <= 0 || h <= 0) {
      content(canvas)
      return
    }
    val density = view.resources.displayMetrics.density
    val rad = Math.toRadians(angle.toDouble())
    val cos = Math.cos(rad).toFloat()
    val sin = Math.sin(rad).toFloat()
    val sheetW = Math.abs(w * cos) + Math.abs(h * sin)
    val sheetH = Math.abs(w * sin) + Math.abs(h * cos)
    val pixelScale = Math.min(1f, Math.sqrt(MAX_PIXELS / (sheetW * sheetH).toDouble()).toFloat())
    val bw = Math.max(1, Math.ceil((sheetW * pixelScale).toDouble()).toInt())
    val bh = Math.max(1, Math.ceil((sheetH * pixelScale).toDouble()).toInt())
    matrix.reset()
    matrix.postTranslate(-w / 2f, -h / 2f)
    matrix.postRotate(-angle)
    matrix.postTranslate(sheetW / 2f, sheetH / 2f)
    matrix.postScale(pixelScale, pixelScale)
    var snapshot = bitmap
    if (snapshot == null || snapshot.width != bw || snapshot.height != bh) {
      snapshot?.recycle()
      snapshot = Bitmap.createBitmap(bw, bh, Bitmap.Config.ARGB_8888)
      bitmap = snapshot
      dirty = true
    }
    if (dirty) {
      snapshot.eraseColor(Color.TRANSPARENT)
      val rec = Canvas(snapshot)
      rec.concat(matrix)
      content(rec)
      dirty = false
    }
    matrix.invert(inverse)

    // Geometry in the bitmap's pixels: x runs from the held edge to the free one.
    val unit = density * pixelScale
    val length = bw.toFloat()
    val foldAt = (fold * unit).coerceIn(0f, length)
    val r = Math.max(1f, radius * unit)
    val n = Math.max(8, Math.min(240, Math.ceil(length / 3.0).toInt()))
    if (cols != n) {
      cols = n
      verts = FloatArray((n + 1) * 4)
      strip = FloatArray((n + 1) * 4)
      colors = IntArray((n + 1) * 2)
      stripColors = IntArray((n + 1) * 2)
    }
    val mid = bh / 2f
    val quarter = Math.PI.toFloat() * r / 2f
    val half2 = Math.PI.toFloat() * r
    // Per column: sheet position, then lighting for the overlay.
    val xs = FloatArray(n + 1)
    val zs = FloatArray(n + 1)
    for (i in 0..n) {
      val t = length * i / n
      var x = t
      var z = 0f
      var vr = 0f
      var vl = 0f
      if (t > foldAt) {
        val s = t - foldAt
        if (s <= half2) {
          val th = s / r
          x = foldAt + r * Math.sin(th.toDouble()).toFloat()
          z = r * (1f - Math.cos(th.toDouble()).toFloat())
          val nx = -Math.sin(th.toDouble()).toFloat()
          val nz = Math.cos(th.toDouble()).toFloat()
          val back = nz < 0f
          val d = Math.max(0f, (if (back) -(nx * LX + nz * LZ) else nx * LX + nz * LZ))
          vr = d
          vl = if (back) 1f else 0f
        } else {
          x = foldAt - (s - half2)
          z = 2f * r
          vr = LZ
          vl = 1f
        }
      }
      xs[i] = x
      zs[i] = 1f
      val d = vr
      val spec = Math.pow(d.toDouble(), 42.0).toFloat()
      val white = (if (vl > 0f) 0.1f else 0.03f) + light * (0.16f * d * d + 0.95f * spec)
      val black = (1f - d) * 0.16f * (if (z > 0f) 1f else 0f) * light
      val a = white - black
      colors[i] = if (a >= 0f) Color.argb((Math.min(1f, a) * 255).toInt(), 255, 255, 255) else Color.argb((Math.min(1f, -a) * 255).toInt(), 12, 18, 40)
    }
    var lo = 0
    var hi = 0
    for (i in 0..n) {
      val t = length * i / n
      if (t <= foldAt) lo = i
      if (t <= foldAt + quarter) hi = i
    }

    canvas.save()
    canvas.concat(inverse)
    val tiltCenter = mid
    // Group 1: the part still flat. Group 2: the roll's front. Group 3: its back and the turned-over flap.
    drawGroup(canvas, snapshot, xs, zs, tiltCenter, bh, 0, lo, false)
    if (shadow > 0f && foldAt < length) {
      drawShadow(canvas, snapshot, xs, zs, tiltCenter, bh, lo, n, unit)
    }
    drawGroup(canvas, snapshot, xs, zs, tiltCenter, bh, lo, hi, true)
    drawGroup(canvas, snapshot, xs, zs, tiltCenter, bh, hi, n, true)
    canvas.restore()
  }

  /** Draws the cells `[from, to)` of the mesh; the others are collapsed onto their neighbours. */
  private fun mesh(xs: FloatArray, zs: FloatArray, mid: Float, bh: Int, from: Int, to: Int) {
    for (i in 0..cols) {
      val c = i.coerceIn(from, to)
      val k = zs[c]
      verts[i * 2] = xs[c]
      verts[i * 2 + 1] = mid + (0f - mid) * k
      verts[(cols + 1) * 2 + i * 2] = xs[c]
      verts[(cols + 1) * 2 + i * 2 + 1] = mid + (bh - mid) * k
    }
  }

  private fun drawGroup(canvas: Canvas, bmp: Bitmap, xs: FloatArray, zs: FloatArray, mid: Float, bh: Int, from: Int, to: Int, shaded: Boolean) {
    if (to <= from) {
      return
    }
    mesh(xs, zs, mid, bh, from, to)
    if (!shaded) {
      canvas.drawBitmapMesh(bmp, cols, 1, verts, 0, null, 0, bitmapPaint)
      return
    }
    // The layers' bounds are given: left to the clip they would be cut to the view's box, and the folded-back part lies outside it.
    var left = Float.MAX_VALUE
    var right = -Float.MAX_VALUE
    for (i in from..to) {
      left = Math.min(left, xs[i])
      right = Math.max(right, xs[i])
    }
    bounds.set(left - 2f, -2f, right + 2f, bh + 2f)
    val layer = canvas.saveLayer(bounds, null)
    canvas.drawBitmapMesh(bmp, cols, 1, verts, 0, null, 0, bitmapPaint)
    // The lighting, kept only where the film is.
    val lit = canvas.saveLayer(bounds, null)
    for (i in 0..cols) {
      val c = i.coerceIn(from, to)
      strip[i * 4] = xs[c]
      strip[i * 4 + 1] = mid + (0f - mid) * zs[c]
      strip[i * 4 + 2] = xs[c]
      strip[i * 4 + 3] = mid + (bh - mid) * zs[c]
      stripColors[i * 2] = colors[c]
      stripColors[i * 2 + 1] = colors[c]
    }
    canvas.drawVertices(Canvas.VertexMode.TRIANGLE_STRIP, (cols + 1) * 4, strip, 0, null, 0, stripColors, 0, null, 0, 0, plainPaint)
    canvas.drawBitmapMesh(bmp, cols, 1, verts, 0, null, 0, maskPaint)
    canvas.restoreToCount(lit)
    canvas.restoreToCount(layer)
  }

  private fun drawShadow(canvas: Canvas, bmp: Bitmap, xs: FloatArray, zs: FloatArray, mid: Float, bh: Int, from: Int, to: Int, unit: Float) {
    mesh(xs, zs, mid, bh, from, to)
    val v = verts
    for (pass in 0 until SHADOW_PASSES) {
      val spread = (pass + 1) * 1.3f * unit
      shadowPaint.colorFilter = PorterDuffColorFilter(Color.argb((12 * shadow * (1f - pass / SHADOW_PASSES.toFloat())).toInt().coerceIn(0, 255), 16, 26, 70), PorterDuff.Mode.SRC_IN)
      canvas.save()
      canvas.translate(spread * 0.7f, spread * 1.4f)
      canvas.drawBitmapMesh(bmp, cols, 1, v, 0, null, 0, shadowPaint)
      canvas.restore()
    }
  }

  private companion object {
    const val MAX_PIXELS = 1_600_000.0
    const val SHADOW_PASSES = 9
    // The light, from the upper left, in the plane of the curl.
    const val LX = -0.55f
    const val LZ = 0.835f
  }
}
