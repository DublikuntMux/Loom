/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.views.loomlist

import android.animation.ValueAnimator
import android.content.Context
import android.os.Build
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import android.view.ViewConfiguration
import android.view.accessibility.AccessibilityNodeInfo
import android.view.animation.DecelerateInterpolator
import android.widget.EdgeEffect
import android.widget.OverScroller
import androidx.core.view.NestedScrollingChild3
import androidx.core.view.NestedScrollingChildHelper
import androidx.core.view.NestedScrollingParent3
import androidx.core.view.ViewCompat
import com.facebook.react.bridge.ReactContext
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.uimanager.PixelUtil
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.views.scroll.ScrollEvent
import com.facebook.react.views.scroll.ScrollEventType
import com.facebook.react.views.view.ReactViewGroup
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * LoomList's scroll host (plan 6.1). It is dumb on purpose: it turns touches and flings into a scroll position, publishes
 * that to the list core on the worker, and applies what the core sends in a mount batch (the rows, laid out by the
 * applier at their content positions, and the host props below).
 *
 * Scrolling is `View.scrollTo` on this view, so children are drawn translated and a frame costs O(1) here. A fling is
 * applied by delta, as RecyclerView's ViewFlinger does, so an edge correction (`loomShift`) never disturbs it.
 */
internal class LoomListView(context: Context) : ReactViewGroup(context), NestedScrollingChild3, NestedScrollingParent3 {
  var horizontal = false
  var scrollEnabled = true
  var showsIndicator = true
  var bounces = true
  var snapToInterval = 0f
  var snapToItems = false
  var scrollEventThrottle = 0

  /** Content size on the main axis, dip (the core's estimate, exact once an edge is placed). */
  private var contentDip = 0f
  /** The map from the native offset to the reported one (plan 5.6): `x0` and `bias`, dip. */
  private var mapX0 = 0.0
  private var mapBias = 0.0
  private var offsetSeq = -1
  private var shiftSeq = -1
  private var animateSeq = -1
  /** The list's content is held (attached, not shown) until the core's first complete frame (plan 9.2). */
  private var hold = true
  /** The core has set this view's scroll position at least once; before that its own position means nothing. */
  private var coreOffsetApplied = false

  private val density = PixelUtil.getDisplayMetricDensity()
  private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
  private val minFling = ViewConfiguration.get(context).scaledMinimumFlingVelocity.toFloat()
  private val maxFling = ViewConfiguration.get(context).scaledMaximumFlingVelocity.toFloat()
  private val scroller = OverScroller(context)
  private var velocityTracker: VelocityTracker? = null
  private var lastTouch = 0f
  private var lastCross = 0f
  private var startTouch = 0f
  private var startCross = 0f
  private var downTime = 0L
  private var dragging = false
  private var flinging = false
  private var lastFlingPos = 0
  private var lastVelocity = 0f
  private var lastDispatch = 0L
  private var animator: ValueAnimator? = null
  private val startGlow = EdgeEffect(context)
  private val endGlow = EdgeEffect(context)
  private val nested = NestedScrollingChildHelper(this)
  private val nestedOffset = IntArray(2)
  private val nestedConsumed = IntArray(2)

  // Bench-only stale-frame check (LoomList `loomTestHooks`): the core publishes each bound row's placement and content
  // version in the same batch as its edits; at draw time every child must sit at that placement and no visible row's
  // content may change while it stays on screen (plan 9.1's invariant). Inert unless the prop is set.
  private var rowChecks: HashMap<Int, Pair<Float, Int>>? = null
  private var lastVersions: HashMap<Int, Int> = HashMap()
  private var checkFrames = 0
  private var posMismatch = 0
  private var staleContent = 0
  /** Blank area of the last batch, dip: visible rows still waiting for a size. */
  private var blankDip = 0f
  private var blankPxFrames = 0.0

  // Sticky row (plan 18.4): translated here every frame, no worker round trip.
  private var stickyTag = 0
  private var stickyFlow = 0f
  private var stickySize = 0f
  private var stickyNext = -1f
  /** The view currently pinned; it draws above its siblings (which may have been created after it). */
  private var stickyView: View? = null

  // Drag to reorder (plan 18.5).
  var reorderable = false
  private var dragView: View? = null
  private var dragStartTranslation = 0f
  private var dragTouchStart = 0f
  private var longPressSent = false
  private val longPress = Runnable {
    if (reorderable && !dragging) {
      beginReorder()
    } else if (!dragging) {
      longPressSent = true
      LoomListNative.publishPress(id, pressX / density, pressY / density, true)
    }
  }
  private var pressX = 0f
  private var pressY = 0f
  private var autoScroll = 0f

  init {
    alpha = 0f // held until the core releases it with loomHold = false
    isHorizontalScrollBarEnabled = false
    isVerticalScrollBarEnabled = false
    nested.isNestedScrollingEnabled = true
    clipChildren = true
  }

  // ---- Offsets

  private fun scrollPos(): Int = if (horizontal) scrollX else scrollY

  private fun viewportPx(): Int = if (horizontal) width else height

  private fun contentPx(): Int = (contentDip * density).roundToInt()

  private fun minScroll(): Int = 0

  private fun maxScroll(): Int = max(0, contentPx() - viewportPx())

  private fun setScroll(pos: Int) {
    if (horizontal) scrollTo(pos, 0) else scrollTo(0, pos)
  }

  /** Moves by `delta` px, within the bounds. Returns the part that was not applied. */
  private fun scrollByInternal(delta: Int): Int {
    if (delta == 0) {
      return 0
    }
    val current = scrollPos()
    val target = (current + delta).coerceIn(minScroll(), maxScroll())
    if (target != current) {
      setScroll(target)
      onScrolled()
    }
    return delta - (target - current)
  }

  private fun onScrolled() {
    publishScroll(lastVelocity / density.toDouble())
    applySticky()
    emitScroll(ScrollEventType.SCROLL)
  }

  /**
   * Publishes the position to the list core. Before the core has placed the first frame there is nothing to publish:
   * the view's own position (0, or a restored one) is not where the list is, and publishing it would make the core
   * abandon the staged initial jump. The first offset arrives in the batch that completes the first frame.
   */
  private fun publishScroll(velocity: Double) {
    if (!coreOffsetApplied) return
    LoomListNative.publish(id, scrollPos() / density.toDouble(), velocity)
  }

  private fun reported(): Double {
    val x = scrollPos() / density.toDouble()
    return if (x >= mapX0 || mapX0 <= 0.0) x + mapBias else x * (mapX0 + mapBias) / mapX0
  }

  private fun emitScroll(type: ScrollEventType) {
    val now = System.currentTimeMillis()
    if (type == ScrollEventType.SCROLL && scrollEventThrottle >= max(17, now - lastDispatch)) {
      return
    }
    val reactContext = context as? ReactContext ?: return
    val dispatcher = UIManagerHelper.getEventDispatcher(reactContext) ?: return
    val surfaceId = UIManagerHelper.getSurfaceId(reactContext)
    val offsetPx = (reported() * density).toFloat()
    val v = lastVelocity
    dispatcher.dispatchEvent(
        ScrollEvent.obtain(
            surfaceId,
            id,
            type,
            if (horizontal) offsetPx else 0f,
            if (horizontal) 0f else offsetPx,
            if (horizontal) v else 0f,
            if (horizontal) 0f else v,
            if (horizontal) contentPx() else width,
            if (horizontal) height else contentPx(),
            width,
            height))
    if (type == ScrollEventType.SCROLL) {
      lastDispatch = now
    }
  }

  // ---- Host props (set in a mount batch, before the rows are laid out; both are drawn together)

  fun setContentDip(value: Float) {
    contentDip = value
    // The scroll bar and the bounds follow the estimate; the position is not touched.
    if (scrollPos() > maxScroll()) {
      setScroll(maxScroll())
    }
    invalidate()
  }

  fun setMap(x0: Double, bias: Double) {
    mapX0 = x0
    mapBias = bias
  }

  /** A jump, or an edge correction that sets the offset (the core's `setOffset`). */
  fun setOffsetCommand(offsetDip: Double, seq: Int) {
    if (seq == offsetSeq) return
    offsetSeq = seq
    coreOffsetApplied = true
    stopFling()
    setScroll((offsetDip * density).roundToInt())
    applySticky()
    emitScroll(ScrollEventType.SCROLL)
  }

  /** An edge correction: the rows moved by the same delta in this batch, so this keeps them where they were. */
  fun shiftCommand(deltaDip: Double, seq: Int) {
    if (seq == shiftSeq) return
    shiftSeq = seq
    coreOffsetApplied = true
    // Not clamped, not published: the core already knows. A fling in progress is unaffected (it runs by delta).
    setScroll(scrollPos() + (deltaDip * density).roundToInt())
    applySticky()
  }

  fun animateCommand(offsetDip: Double, seq: Int) {
    if (seq == animateSeq) return
    animateSeq = seq
    animateTo((offsetDip * density).roundToInt())
  }

  fun setHold(value: Boolean) {
    hold = value
    // The list's content is held (attached, not shown) until the first frame is complete (plan 9.2).
    alpha = if (value) 0f else 1f
  }

  fun setBlankDip(value: Float) {
    blankDip = value
  }

  fun setRowChecks(values: ReadableArray?) {
    android.util.Log.i("LoomListCheck", "setRowChecks ${values?.size() ?: "null"}")
    if (values == null) {
      rowChecks = null
      return
    }
    val next = HashMap<Int, Pair<Float, Int>>(values.size())
    for (i in 0 until values.size()) {
      val entry = values.getArray(i) ?: continue
      if (entry.size() < 5) continue
      next[entry.getInt(0)] = Pair((entry.getDouble(2) * density).toFloat(), entry.getInt(4))
    }
    rowChecks = next
  }

  private fun logCheck() {
    android.util.Log.i(
        "LoomListCheck",
        "frames=$checkFrames posMismatch=$posMismatch staleContent=$staleContent blankPxFrames=${blankPxFrames.toLong()}")
  }

  private fun checkRows() {
    val checks = rowChecks ?: return
    checkFrames++
    blankPxFrames += blankDip * density
    val viewport = viewportPx()
    val pos = scrollPos()
    val visibleNow = HashMap<Int, Int>()
    for (i in 0 until childCount) {
      val child = getChildAt(i)
      val check = checks[child.id] ?: continue
      if (kotlin.math.abs(child.top - check.first) > 2f) {
        posMismatch++
      }
      if (child.top + child.height > pos && child.top < pos + viewport) {
        visibleNow[child.id] = check.second
        val before = lastVersions[child.id]
        if (before != null && before != check.second) {
          staleContent++
        }
      }
    }
    lastVersions = visibleNow
    if (checkFrames % 30 == 0) {
      logCheck()
    }
  }

  fun setSticky(values: DoubleArray?) {
    if (values == null || values.size < 5 || values[0] == 0.0) {
      resetSticky()
      stickyTag = 0
      return
    }
    if (stickyTag != values[1].toInt()) {
      resetSticky()
    }
    stickyTag = values[1].toInt()
    stickyFlow = (values[2] * density).toFloat()
    stickySize = (values[3] * density).toFloat()
    stickyNext = if (values[4] < 0) -1f else (values[4] * density).toFloat()
    applySticky()
  }

  private fun resetSticky() {
    stickyView?.let {
      it.translationX = 0f
      it.translationY = 0f
      it.translationZ = 0f
    }
    stickyView = null
  }

  private fun applySticky() {
    if (stickyTag == 0) return
    val view = findViewById<View>(stickyTag) ?: return
    if (stickyView !== view) {
      resetSticky()
      stickyView = view
      // A pinned row sits at the viewport edge, over rows that were created after it (child order would hide it).
      view.translationZ = 1f
    }
    val pos = scrollPos().toFloat()
    var y = max(pos, stickyFlow)
    if (stickyNext >= 0) {
      y = min(y, stickyNext - stickySize)
    }
    val shift = y - stickyFlow
    if (horizontal) view.translationX = shift else view.translationY = shift
  }

  // ---- Touch

  override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
    when (ev.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        downTime = ev.eventTime
        pressX = ev.x + scrollX
        pressY = ev.y + scrollY
        longPressSent = false
        removeCallbacks(longPress)
        postDelayed(longPress, ViewConfiguration.getLongPressTimeout().toLong())
        startTouch = if (horizontal) ev.x else ev.y
        startCross = if (horizontal) ev.y else ev.x
      }
      MotionEvent.ACTION_MOVE -> {
        val moved = abs((if (horizontal) ev.x else ev.y) - startTouch)
        if (moved > touchSlop) removeCallbacks(longPress)
      }
      MotionEvent.ACTION_UP -> {
        removeCallbacks(longPress)
        val moved = abs((if (horizontal) ev.x else ev.y) - startTouch)
        if (!dragging && !longPressSent && moved <= touchSlop && dragView == null) {
          // A tap: native rows have no JS responder, so the worker finds the pressable node under the point.
          LoomListNative.publishPress(id, pressX / density, pressY / density, false)
        }
      }
      MotionEvent.ACTION_CANCEL -> removeCallbacks(longPress)
    }
    return super.dispatchTouchEvent(ev)
  }

  override fun onInterceptTouchEvent(ev: MotionEvent): Boolean {
    if (!scrollEnabled) return false
    when (ev.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        lastTouch = if (horizontal) ev.x else ev.y
        lastCross = if (horizontal) ev.y else ev.x
        if (flinging) {
          stopFling()
          dragging = true
          parent?.requestDisallowInterceptTouchEvent(true)
          return true
        }
        startNestedScroll(if (horizontal) ViewCompat.SCROLL_AXIS_HORIZONTAL else ViewCompat.SCROLL_AXIS_VERTICAL)
      }
      MotionEvent.ACTION_MOVE -> {
        val main = abs((if (horizontal) ev.x else ev.y) - lastTouch)
        val cross = abs((if (horizontal) ev.y else ev.x) - lastCross)
        if (main > touchSlop && main > cross) {
          // Direction lock: mostly along the list's axis is ours (plan 18.6).
          dragging = true
          lastTouch = if (horizontal) ev.x else ev.y
          parent?.requestDisallowInterceptTouchEvent(true)
          emitScroll(ScrollEventType.BEGIN_DRAG)
          return true
        }
      }
    }
    return dragging
  }

  override fun onTouchEvent(ev: MotionEvent): Boolean {
    if (!scrollEnabled && dragView == null) return false
    val tracker = velocityTracker ?: VelocityTracker.obtain().also { velocityTracker = it }
    tracker.addMovement(ev)
    when (ev.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        lastTouch = if (horizontal) ev.x else ev.y
        return true
      }
      MotionEvent.ACTION_MOVE -> {
        val position = if (horizontal) ev.x else ev.y
        if (dragView != null) {
          moveReorder(position)
          return true
        }
        var delta = (lastTouch - position).roundToInt()
        lastTouch = position
        if (!dragging && abs(delta) > 0) {
          dragging = true
          emitScroll(ScrollEventType.BEGIN_DRAG)
        }
        if (dispatchNestedPreScroll(
            if (horizontal) delta else 0, if (horizontal) 0 else delta, nestedConsumed, nestedOffset)) {
          delta -= if (horizontal) nestedConsumed[0] else nestedConsumed[1]
        }
        tracker.computeCurrentVelocity(1000, maxFling)
        lastVelocity = -(if (horizontal) tracker.xVelocity else tracker.yVelocity)
        val unapplied = scrollByInternal(delta)
        if (unapplied != 0 && bounces) {
          pullEdge(unapplied, ev)
        }
        return true
      }
      MotionEvent.ACTION_UP,
      MotionEvent.ACTION_CANCEL -> {
        if (dragView != null) {
          endReorder(ev.actionMasked == MotionEvent.ACTION_CANCEL)
          recycleTracker()
          return true
        }
        tracker.computeCurrentVelocity(1000, maxFling)
        val velocity = -(if (horizontal) tracker.xVelocity else tracker.yVelocity)
        val wasDragging = dragging
        dragging = false
        recycleTracker()
        startGlow.onRelease()
        endGlow.onRelease()
        stopNestedScroll()
        if (wasDragging) {
          emitScroll(ScrollEventType.END_DRAG)
          if (abs(velocity) > minFling) {
            fling(velocity.roundToInt())
          } else {
            lastVelocity = 0f
            publishScroll(0.0)
          }
        }
        return true
      }
    }
    return true
  }

  private fun recycleTracker() {
    velocityTracker?.recycle()
    velocityTracker = null
  }

  private fun pullEdge(unapplied: Int, ev: MotionEvent) {
    val fraction = abs(unapplied).toFloat() / max(1, viewportPx())
    val atStart = scrollPos() <= minScroll() && unapplied < 0
    val atEnd = scrollPos() >= maxScroll() && unapplied > 0
    val cross = (if (horizontal) ev.y else ev.x) / max(1, if (horizontal) height else width)
    if (atStart) startGlow.onPull(fraction, 1f - cross) else if (atEnd) endGlow.onPull(fraction, cross)
    invalidate()
  }

  // ---- Fling by delta (plan 6.1)

  private fun fling(velocity: Int) {
    flinging = true
    lastFlingPos = scrollPos()
    lastVelocity = velocity.toFloat()
    emitScroll(ScrollEventType.MOMENTUM_BEGIN)
    if (horizontal) {
      scroller.fling(lastFlingPos, 0, velocity, 0, Int.MIN_VALUE / 2, Int.MAX_VALUE / 2, 0, 0)
    } else {
      scroller.fling(0, lastFlingPos, 0, velocity, 0, 0, Int.MIN_VALUE / 2, Int.MAX_VALUE / 2)
    }
    postOnAnimation(flingStep)
  }

  private val flingStep = object : Runnable {
    override fun run() {
      if (!flinging) return
      val more = scroller.computeScrollOffset()
      val current = if (horizontal) scroller.currX else scroller.currY
      val delta = current - lastFlingPos
      lastFlingPos = current
      lastVelocity = scroller.currVelocity * (if (delta < 0) -1 else 1)
      val unapplied = scrollByInternal(delta)
      if (unapplied != 0) {
        if (unapplied < 0) startGlow.onAbsorb(abs(lastVelocity).roundToInt()) else endGlow.onAbsorb(abs(lastVelocity).roundToInt())
        invalidate()
        finishFling()
        return
      }
      if (more) {
        postOnAnimation(this)
      } else {
        finishFling()
      }
    }
  }

  private fun finishFling() {
    if (!flinging) return
    flinging = false
    scroller.abortAnimation()
    lastVelocity = 0f
    publishScroll(0.0)
    emitScroll(ScrollEventType.MOMENTUM_END)
  }

  private fun stopFling() {
    animator?.cancel()
    if (flinging) {
      flinging = false
      scroller.abortAnimation()
      lastVelocity = 0f
    }
  }

  fun animateTo(targetPx: Int) {
    stopFling()
    val clamped = targetPx.coerceIn(minScroll(), maxScroll())
    val from = scrollPos()
    animator = ValueAnimator.ofInt(from, clamped).apply {
      duration = 260
      interpolator = DecelerateInterpolator()
      var last = from
      addUpdateListener {
        val value = it.animatedValue as Int
        scrollByInternal(value - last)
        last = value
      }
      start()
    }
  }

  // ---- Reorder (plan 18.5): the lifted row follows the finger on this thread; the core is told the centre

  private fun rowAt(x: Float, y: Float): View? {
    val px = x + scrollX
    val py = y + scrollY
    for (i in childCount - 1 downTo 0) {
      val child = getChildAt(i)
      if (child.visibility == View.VISIBLE && px >= child.left && px <= child.right && py >= child.top && py <= child.bottom) {
        return child
      }
    }
    return null
  }

  private fun beginReorder() {
    val view = rowAt(pressX - scrollX, pressY - scrollY) ?: return
    dragView = view
    dragStartTranslation = if (horizontal) view.translationX else view.translationY
    dragTouchStart = if (horizontal) pressX else pressY
    view.animate().scaleX(1.04f).scaleY(1.04f).setDuration(120).start()
    view.elevation = 12f * density
    parent?.requestDisallowInterceptTouchEvent(true)
    LoomListNative.publishDrag(id, 1, view.id, 0.0)
  }

  private fun moveReorder(position: Float) {
    val view = dragView ?: return
    val finger = position + scrollPos()
    val translation = finger - dragTouchStart
    if (horizontal) view.translationX = translation else view.translationY = translation
    val center = (if (horizontal) view.left + view.width / 2f else view.top + view.height / 2f) + translation
    LoomListNative.publishDrag(id, 2, view.id, center / density.toDouble())
    // Autoscroll near the edges, faster the closer the finger is to them.
    val edge = viewportPx() * 0.15f
    val local = position
    autoScroll = when {
      local < edge -> -(edge - local) / edge * 18f * density
      local > viewportPx() - edge -> (local - (viewportPx() - edge)) / edge * 18f * density
      else -> 0f
    }
    if (autoScroll != 0f) postOnAnimation(autoScrollStep)
  }

  private val autoScrollStep = object : Runnable {
    override fun run() {
      val view = dragView ?: return
      if (autoScroll == 0f) return
      val applied = autoScroll.roundToInt()
      scrollByInternal(applied)
      dragTouchStart -= 0f
      if (horizontal) view.translationX += applied else view.translationY += applied
      postOnAnimation(this)
    }
  }

  private fun endReorder(cancelled: Boolean) {
    val view = dragView ?: return
    dragView = null
    autoScroll = 0f
    view.animate().scaleX(1f).scaleY(1f).translationX(0f).translationY(0f).setDuration(160).withEndAction {
      view.elevation = 0f
    }.start()
    LoomListNative.publishDrag(id, if (cancelled) 4 else 3, view.id, 0.0)
  }

  // ---- Edge glow

  // Hardware-accelerated rendering records the view through dispatchDraw, not draw(Canvas): the edge glow and the
  // bench check have to live here or they never run.
  override fun dispatchDraw(canvas: android.graphics.Canvas) {
    super.dispatchDraw(canvas)
    if (rowChecks != null) checkRows()
    if (!bounces) return
    var invalidate = false
    if (!startGlow.isFinished) {
      val save = canvas.save()
      startGlow.setSize(width, height)
      canvas.translate(scrollX.toFloat(), scrollY.toFloat())
      if (horizontal) {
        canvas.rotate(-90f)
        canvas.translate(-height.toFloat(), 0f)
      }
      invalidate = startGlow.draw(canvas) or invalidate
      canvas.restoreToCount(save)
    }
    if (!endGlow.isFinished) {
      val save = canvas.save()
      endGlow.setSize(width, height)
      canvas.translate(scrollX.toFloat(), scrollY.toFloat())
      if (horizontal) {
        canvas.translate(width.toFloat(), 0f)
        canvas.rotate(90f)
      } else {
        canvas.translate(-width.toFloat(), height.toFloat())
        canvas.rotate(180f, width.toFloat(), 0f)
      }
      invalidate = endGlow.draw(canvas) or invalidate
      canvas.restoreToCount(save)
    }
    if (invalidate) postInvalidateOnAnimation()
  }

  // ---- Size and lifecycle

  /** The per-frame apply budget: 4 ms at 60 Hz, scaled to this display (plan 8.1). */
  private fun publishBudget() {
    val hz = display?.refreshRate?.takeIf { it > 1f } ?: 60f
    val budget = (4000f * 60f / hz).roundToInt().coerceIn(2000, 8000)
    LoomListNative.publishBudget(id, budget)
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    // The viewport changed: the core plans again around the same anchor (once it owns the position).
    publishScroll(0.0)
    publishBudget()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    liveTags.add(id)
    publishBudget()
    publishScroll(0.0)
  }

  override fun onDetachedFromWindow() {
    stopFling()
    removeCallbacks(longPress)
    liveTags.remove(id)
    if (rowChecks != null) logCheck()
    super.onDetachedFromWindow()
  }

  // ---- Accessibility: scroll actions move by a viewport (the rows are prepared by the core as it moves)

  override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
    super.onInitializeAccessibilityNodeInfo(info)
    info.className = "android.widget.ScrollView"
    info.isScrollable = scrollEnabled
    if (scrollPos() > minScroll()) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_BACKWARD)
    if (scrollPos() < maxScroll()) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_FORWARD)
  }

  override fun performAccessibilityAction(action: Int, arguments: android.os.Bundle?): Boolean {
    when (action) {
      AccessibilityNodeInfo.ACTION_SCROLL_FORWARD -> {
        animateTo(scrollPos() + viewportPx() * 3 / 4)
        return true
      }
      AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD -> {
        animateTo(scrollPos() - viewportPx() * 3 / 4)
        return true
      }
    }
    return super.performAccessibilityAction(action, arguments)
  }

  override fun canScrollVertically(direction: Int): Boolean {
    if (horizontal) return false
    return if (direction < 0) scrollPos() > minScroll() else scrollPos() < maxScroll()
  }

  override fun canScrollHorizontally(direction: Int): Boolean {
    if (!horizontal) return false
    return if (direction < 0) scrollPos() > minScroll() else scrollPos() < maxScroll()
  }

  override fun computeVerticalScrollRange(): Int = if (showsIndicator) contentPx() else 0
  override fun computeVerticalScrollOffset(): Int = reported().times(density).toInt()
  override fun computeVerticalScrollExtent(): Int = height

  // ---- NestedScrollingChild3

  override fun setNestedScrollingEnabled(enabled: Boolean) = nested.setNestedScrollingEnabled(enabled)
  override fun isNestedScrollingEnabled(): Boolean = nested.isNestedScrollingEnabled
  override fun startNestedScroll(axes: Int): Boolean = nested.startNestedScroll(axes)
  override fun stopNestedScroll() = nested.stopNestedScroll()
  override fun hasNestedScrollingParent(): Boolean = nested.hasNestedScrollingParent()
  override fun dispatchNestedScroll(dxConsumed: Int, dyConsumed: Int, dxUnconsumed: Int, dyUnconsumed: Int, offsetInWindow: IntArray?): Boolean =
      nested.dispatchNestedScroll(dxConsumed, dyConsumed, dxUnconsumed, dyUnconsumed, offsetInWindow)
  override fun dispatchNestedPreScroll(dx: Int, dy: Int, consumed: IntArray?, offsetInWindow: IntArray?): Boolean =
      nested.dispatchNestedPreScroll(dx, dy, consumed, offsetInWindow)
  override fun dispatchNestedFling(velocityX: Float, velocityY: Float, consumed: Boolean): Boolean =
      nested.dispatchNestedFling(velocityX, velocityY, consumed)
  override fun dispatchNestedPreFling(velocityX: Float, velocityY: Float): Boolean = nested.dispatchNestedPreFling(velocityX, velocityY)
  override fun startNestedScroll(axes: Int, type: Int): Boolean = nested.startNestedScroll(axes, type)
  override fun stopNestedScroll(type: Int) = nested.stopNestedScroll(type)
  override fun hasNestedScrollingParent(type: Int): Boolean = nested.hasNestedScrollingParent(type)
  override fun dispatchNestedScroll(dxConsumed: Int, dyConsumed: Int, dxUnconsumed: Int, dyUnconsumed: Int, offsetInWindow: IntArray?, type: Int): Boolean =
      nested.dispatchNestedScroll(dxConsumed, dyConsumed, dxUnconsumed, dyUnconsumed, offsetInWindow, type)
  override fun dispatchNestedScroll(dxConsumed: Int, dyConsumed: Int, dxUnconsumed: Int, dyUnconsumed: Int, offsetInWindow: IntArray?, type: Int, consumed: IntArray) =
      nested.dispatchNestedScroll(dxConsumed, dyConsumed, dxUnconsumed, dyUnconsumed, offsetInWindow, type, consumed)
  override fun dispatchNestedPreScroll(dx: Int, dy: Int, consumed: IntArray?, offsetInWindow: IntArray?, type: Int): Boolean =
      nested.dispatchNestedPreScroll(dx, dy, consumed, offsetInWindow, type)

  // ---- NestedScrollingParent3: a list inside a row scrolls the row's list only along the parent's axis
  // (plan 18.6). An inner list's horizontal drag starts a horizontal nested scroll, which a vertical parent
  // refuses; a vertical drag never starts one, so the outer list's normal interception takes it. This is the
  // direction lock, expressed by the axes contract rather than by a gesture heuristic.

  private val parentMainAxis: Int
    get() = if (horizontal) ViewCompat.SCROLL_AXIS_HORIZONTAL else ViewCompat.SCROLL_AXIS_VERTICAL

  override fun onStartNestedScroll(child: View, target: View, axes: Int, type: Int): Boolean =
      (axes and parentMainAxis) != 0

  override fun onNestedScrollAccepted(child: View, target: View, axes: Int, type: Int) {}

  override fun onStopNestedScroll(target: View, type: Int) {}

  private fun consumeNested(delta: Int, consumed: IntArray) {
    if (delta == 0) {
      return
    }
    val before = scrollPos()
    scrollByInternal(delta)
    consumed[if (horizontal) 0 else 1] += scrollPos() - before
  }

  override fun onNestedPreScroll(target: View, dx: Int, dy: Int, consumed: IntArray, type: Int) {
    consumeNested(if (horizontal) dx else dy, consumed)
  }

  override fun onNestedScroll(
      target: View,
      dxConsumed: Int,
      dyConsumed: Int,
      dxUnconsumed: Int,
      dyUnconsumed: Int,
      type: Int,
      consumed: IntArray,
  ) {
    consumeNested(if (horizontal) dxUnconsumed else dyUnconsumed, consumed)
  }

  override fun onNestedScroll(
      target: View,
      dxConsumed: Int,
      dyConsumed: Int,
      dxUnconsumed: Int,
      dyUnconsumed: Int,
      type: Int,
  ) {
    onNestedScroll(target, dxConsumed, dyConsumed, dxUnconsumed, dyUnconsumed, type, IntArray(2))
  }

  override fun onNestedFling(target: View, velocityX: Float, velocityY: Float, consumed: Boolean): Boolean = false

  override fun onNestedPreFling(target: View, velocityX: Float, velocityY: Float): Boolean = false

  // Un-typed variants (NestedScrollingParent).
  override fun onStartNestedScroll(child: View, target: View, axes: Int): Boolean =
      onStartNestedScroll(child, target, axes, ViewCompat.TYPE_TOUCH)

  override fun onNestedScrollAccepted(child: View, target: View, axes: Int) {
    onNestedScrollAccepted(child, target, axes, ViewCompat.TYPE_TOUCH)
  }

  override fun onStopNestedScroll(target: View) {
    onStopNestedScroll(target, ViewCompat.TYPE_TOUCH)
  }

  override fun onNestedScroll(
      target: View,
      dxConsumed: Int,
      dyConsumed: Int,
      dxUnconsumed: Int,
      dyUnconsumed: Int,
  ) {
    onNestedScroll(target, dxConsumed, dyConsumed, dxUnconsumed, dyUnconsumed, ViewCompat.TYPE_TOUCH, IntArray(2))
  }

  override fun onNestedPreScroll(target: View, dx: Int, dy: Int, consumed: IntArray) {
    onNestedPreScroll(target, dx, dy, consumed, ViewCompat.TYPE_TOUCH)
  }

  companion object {
    /** The lists mounted on this process: apply costs are published to each after a batch (plan 8.1). */
    internal val liveTags: MutableSet<Int> = java.util.Collections.synchronizedSet(java.util.HashSet())
  }
}
