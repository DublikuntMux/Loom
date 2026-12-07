/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.fabric

import android.app.Activity
import android.content.res.Configuration
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.Choreographer
import android.view.MotionEvent
import android.view.VelocityTracker
import android.view.View
import com.facebook.react.uimanager.IllegalViewOperationException
import android.view.ViewConfiguration
import android.view.ViewGroup
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsAnimationCompat
import androidx.core.view.WindowInsetsCompat
import com.facebook.proguard.annotations.DoNotStripAny
import com.facebook.react.fabric.mounting.MountingManager
import java.lang.ref.WeakReference

/**
 * Loom's Android entry points for native sources and style conditions: the window's safe area and keyboard (from a
 * 0x0 probe view in the activity's content, so the app's own inset listeners are untouched), light/dark and reduce
 * motion, scroll offsets, pans with release velocity, and the frame loop of release springs. Values are in dp.
 */
@DoNotStripAny
internal object LoomPlatform {
  @JvmStatic private external fun nativeInstall()

  /** The view apply, debug builds only: the jank reporter times it and the frame monitor counts it as mount. */
  @JvmStatic external fun nativeJankApplyBegin()

  @JvmStatic external fun nativeJankApplyEnd()

  @JvmStatic private external fun nativeFramesResumed()

  @JvmStatic private external fun nativeSafeArea(top: Double, right: Double, bottom: Double, left: Double)

  @JvmStatic private external fun nativeKeyboard(height: Double, progress: Double)
  @JvmStatic private external fun nativeKeyboardWanted(): Boolean

  @JvmStatic private external fun nativeMedia(colorScheme: Int, reduceMotion: Boolean)

  @JvmStatic private external fun nativeSourcesUsed(): Boolean

  @JvmStatic private external fun nativeReportViewProblem(tag: Int, message: String, isError: Boolean): Boolean

  /** Hands a native problem about one view to development JavaScript, which logs it with the view's component path. */
  @JvmStatic
  fun reportViewProblem(tag: Int, message: String, isError: Boolean): Boolean =
      try {
        nativeReportViewProblem(tag, message, isError)
      } catch (ignored: UnsatisfiedLinkError) {
        false
      }

  @JvmStatic private external fun nativeState(tag: Int, kind: Int, on: Boolean)

  private const val KIND_FOCUSED = 2
  private const val KIND_PRESSED = 3
  /** Pressable's retention: the press ends when the finger leaves the view's bounds by more than this (dp). */
  private const val PRESS_RETENTION_DP = 20f
  private var pressTag = -1
  private var pressView: WeakReference<View>? = null

  /** A text input gained or lost focus (`:focused`). */
  @JvmStatic
  fun focused(tag: Int, on: Boolean) {
    if (installed) {
      nativeState(tag, KIND_FOCUSED, on)
    }
  }

  /**
   * The root touch stream (`:pressed`): down presses the hit view, a move out of its bounds plus the retention
   * distance releases it for the rest of the touch, and up, cancel or a native gesture taking over release it.
   */
  @JvmStatic
  fun touch(root: ViewGroup, event: MotionEvent, targetTag: Int) {
    if (!installed) {
      return
    }
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        releasePress()
        if (targetTag > 0) {
          pressTag = targetTag
          pressView = WeakReference(root.findViewById<View>(targetTag))
          nativeState(targetTag, KIND_PRESSED, true)
        }
      }
      MotionEvent.ACTION_MOVE -> {
        val view = pressView?.get() ?: return
        if (pressTag == -1) {
          return
        }
        val at = IntArray(2)
        view.getLocationOnScreen(at)
        val slop = PRESS_RETENTION_DP * view.resources.displayMetrics.density
        val x = event.rawX
        val y = event.rawY
        if (x < at[0] - slop || x > at[0] + view.width + slop || y < at[1] - slop || y > at[1] + view.height + slop) {
          releasePress()
        }
      }
      MotionEvent.ACTION_UP,
      MotionEvent.ACTION_CANCEL -> releasePress()
    }
  }

  @JvmStatic
  fun releasePress() {
    if (pressTag != -1) {
      nativeState(pressTag, KIND_PRESSED, false)
      pressTag = -1
      pressView = null
    }
  }

  @JvmStatic private external fun nativeScrolled(tag: Int, x: Double, y: Double)

  @JvmStatic
  private external fun nativePanned(
      tag: Int,
      x: Double,
      y: Double,
      active: Boolean,
      vx: Double,
      vy: Double,
      fingers: Int,
  )

  @JvmStatic private external fun nativePointed(tag: Int, x: Double, y: Double, inside: Boolean)

  @JvmStatic
  private external fun nativeGestured(
      tag: Int,
      scale: Double,
      rotation: Double,
      focalX: Double,
      focalY: Double,
      pressed: Boolean,
      fingers: Int,
  )

  @JvmStatic private external fun nativeStepSprings(dt: Double): Boolean

  @JvmStatic private external fun nativeDisplayLinkTick(seconds: Double)

  /** A class's timing: entry `i` of the six-per-entry `timings` (seconds, then a cubic-bezier). */
  private class VtTiming(timings: DoubleArray, i: Int) {
    val durationMs = (timings[i * 6] * 1000).toLong()
    val delayMs = (timings[i * 6 + 1] * 1000).toLong()
    val interpolator =
        android.view.animation.PathInterpolator(
            timings[i * 6 + 2].toFloat(), timings[i * 6 + 3].toFloat(), timings[i * 6 + 4].toFloat(), timings[i * 6 + 5].toFloat())
  }

  private class VtOld(
      val name: String,
      val tag: Int,
      val rect: android.graphics.Rect,
      val bitmap: android.graphics.Bitmap?,
      val timing: VtTiming,
  )

  private class VtCaptured(val olds: List<VtOld>, val host: WeakReference<View>)

  internal fun viewFor(tag: Int): View? {
    val surface = mounting?.get()?.getSurfaceManagerForView(tag) ?: return null
    return try {
      if (surface.getViewExists(tag)) surface.getView(tag) else null
    } catch (ignored: IllegalViewOperationException) {
      // The surface stopped between the check and the lookup.
      null
    }
  }

  private fun windowRect(view: View): android.graphics.Rect {
    val at = IntArray(2)
    view.getLocationInWindow(at)
    return android.graphics.Rect(at[0], at[1], at[0] + view.width, at[1] + view.height)
  }

  private fun reduceMotion(view: View): Boolean =
      try {
        Settings.Global.getFloat(view.context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
      } catch (ignored: Throwable) {
        false
      }

  /** Native, UI thread, before the batch mounts: each old view's place in the window and a picture of it. */
  @JvmStatic
  private fun onViewTransitionCapture(tags: IntArray, names: Array<String>, classes: Array<String>, timings: DoubleArray): Any? {
    val olds = ArrayList<VtOld>()
    var host: View? = null
    for (i in tags.indices) {
      if (classes[i] == "none") {
        continue
      }
      val view = viewFor(tags[i]) ?: continue
      if (!view.isAttachedToWindow || view.width <= 0 || view.height <= 0) {
        continue
      }
      if (host == null) {
        if (reduceMotion(view)) {
          return null
        }
        host = view.rootView
      }
      val bitmap =
          try {
            android.graphics.Bitmap.createBitmap(view.width, view.height, android.graphics.Bitmap.Config.ARGB_8888).also {
              view.draw(android.graphics.Canvas(it))
            }
          } catch (ignored: Throwable) {
            null
          }
      olds.add(VtOld(names[i], tags[i], windowRect(view), bitmap, VtTiming(timings, i)))
    }
    return if (host == null) null else VtCaptured(olds, WeakReference(host))
  }

  /** Native, after the batch mounted: moves, cross-fades, enters and exits (any thread). */
  @JvmStatic
  private fun onViewTransitionAnimate(
      captured: Any?,
      tags: IntArray,
      names: Array<String>,
      classes: Array<String>,
      timings: DoubleArray,
  ) {
    val state = captured as? VtCaptured ?: return
    if (Looper.myLooper() == Looper.getMainLooper()) {
      // Right after the batch mounted, before the next frame draws the new layout.
      animateViewTransition(state, tags, names, classes, timings)
    } else {
      main.post { animateViewTransition(state, tags, names, classes, timings) }
    }
  }

  private fun overlayPicture(host: View, old: VtOld, to: android.graphics.Rect, timing: VtTiming) {
    val bitmap = old.bitmap ?: return
    val drawable = android.graphics.drawable.BitmapDrawable(host.resources, bitmap)
    drawable.bounds = old.rect
    host.overlay.add(drawable)
    val from = android.graphics.Rect(old.rect)
    val animator = android.animation.ValueAnimator.ofFloat(0f, 1f)
    animator.duration = timing.durationMs
    animator.startDelay = timing.delayMs
    animator.interpolator = timing.interpolator
    animator.addUpdateListener {
      val t = it.animatedValue as Float
      drawable.setBounds(
          (from.left + (to.left - from.left) * t).toInt(),
          (from.top + (to.top - from.top) * t).toInt(),
          (from.right + (to.right - from.right) * t).toInt(),
          (from.bottom + (to.bottom - from.bottom) * t).toInt(),
      )
      drawable.alpha = ((1 - t) * 255).toInt()
    }
    animator.addListener(
        object : android.animation.AnimatorListenerAdapter() {
          override fun onAnimationEnd(animation: android.animation.Animator) {
            host.overlay.remove(drawable)
          }
        })
    animator.start()
  }

  private fun animateViewTransition(
      state: VtCaptured,
      tags: IntArray,
      names: Array<String>,
      classes: Array<String>,
      timings: DoubleArray,
  ) {
    val host = state.host.get() ?: return
    val byName = HashMap<String, VtOld>()
    for (old in state.olds) {
      byName[old.name] = old
    }
    for (i in tags.indices) {
      if (classes[i] == "none") {
        continue
      }
      val view = viewFor(tags[i]) ?: continue
      if (!view.isAttachedToWindow) {
        continue
      }
      val timing = VtTiming(timings, i)
      val old = byName.remove(names[i])
      if (old == null) {
        // Enter.
        val alpha = view.alpha
        view.alpha = 0f
        view.animate().alpha(alpha).setDuration(timing.durationMs).setStartDelay(timing.delayMs)
            .setInterpolator(timing.interpolator).start()
        continue
      }
      val next = windowRect(view)
      if (next == old.rect && old.tag == tags[i]) {
        continue
      }
      if (next.width() <= 0 || next.height() <= 0) {
        continue
      }
      // Update or share: the live view starts where the old one was (scaled around its center).
      val tx = view.translationX
      val ty = view.translationY
      val sx = view.scaleX
      val sy = view.scaleY
      view.translationX = tx + (old.rect.exactCenterX() - next.exactCenterX())
      view.translationY = ty + (old.rect.exactCenterY() - next.exactCenterY())
      view.scaleX = sx * old.rect.width() / next.width()
      view.scaleY = sy * old.rect.height() / next.height()
      view.animate().translationX(tx).translationY(ty).scaleX(sx).scaleY(sy)
          .setDuration(timing.durationMs).setStartDelay(timing.delayMs).setInterpolator(timing.interpolator).start()
      if (old.tag != tags[i] || old.rect.width() != next.width() || old.rect.height() != next.height()) {
        // A shared element (or a resized view): the old picture fades out along the same path over the new one.
        val alpha = view.alpha
        view.alpha = 0f
        view.animate().alpha(alpha)
        overlayPicture(host, old, next, timing)
      }
    }
    // Exits: names only on the old side.
    for (old in byName.values) {
      overlayPicture(host, old, old.rect, old.timing)
    }
  }

  private var displayLinkRunning = false

  /** Native: `LoomDisplayLink` (transition styles, the frame monitor) starts or stops its frame loop (any thread). */
  @JvmStatic
  private fun onDisplayLink(run: Boolean) {
    main.post {
      if (run == displayLinkRunning) {
        return@post
      }
      displayLinkRunning = run
      if (run) {
        Choreographer.getInstance().postFrameCallback(displayLinkFrame)
      } else {
        Choreographer.getInstance().removeFrameCallback(displayLinkFrame)
      }
    }
  }

  private val displayLinkFrame =
      object : Choreographer.FrameCallback {
        override fun doFrame(frameTimeNanos: Long) {
          if (!displayLinkRunning) {
            return
          }
          nativeDisplayLinkTick(frameTimeNanos / 1e9)
          if (displayLinkRunning) {
            Choreographer.getInstance().postFrameCallback(this)
          }
        }
      }

  private val main = Handler(Looper.getMainLooper())
  private var mounting: WeakReference<MountingManager>? = null
  private var probeActivity: WeakReference<Activity>? = null
  private var installed = false
  private var keyboardShown = 0.0
  private var springsRunning = false
  private var probeView: WeakReference<View>? = null
  private var lastFrameNanos = 0L

  /** UI thread, when the React host resumes: the native libraries are loaded and the activity is known. */
  @JvmStatic
  fun onHostResume(activity: Activity?, mountingManager: MountingManager) {
    mounting = WeakReference(mountingManager)
    try {
      if (!installed) {
        nativeInstall()
        installed = true
      }
    } catch (ignored: UnsatisfiedLinkError) {
      return // a build without the Loom renderer
    }
    // Frames resume after time away: the first one must not span it (LoomFrameMonitor).
    nativeFramesResumed()
    LoomPaintHost.install(activity)
    if (activity != null && probeActivity?.get() !== activity) {
      probeActivity = WeakReference(activity)
      attachProbe(activity)
    }
  }

  private fun density(view: View): Float = view.resources.displayMetrics.density

  private fun attachProbe(activity: Activity) {
    val content = activity.findViewById<ViewGroup>(android.R.id.content) ?: return
    val probe =
        object : View(activity) {
          override fun onConfigurationChanged(newConfig: Configuration) {
            super.onConfigurationChanged(newConfig)
            sendMedia(this)
          }
        }
    probe.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    content.addView(probe, 0, ViewGroup.LayoutParams(0, 0))
    probeView = WeakReference(probe)
    ViewCompat.setOnApplyWindowInsetsListener(probe) { view, insets ->
      sendInsets(view, insets, null)
      insets
    }
    ViewCompat.setWindowInsetsAnimationCallback(
        probe,
        object : WindowInsetsAnimationCompat.Callback(DISPATCH_MODE_CONTINUE_ON_SUBTREE) {
          override fun onProgress(
              insets: WindowInsetsCompat,
              running: MutableList<WindowInsetsAnimationCompat>,
          ): WindowInsetsCompat {
            sendInsets(probe, insets, running)
            return insets
          }
        },
    )
    ViewCompat.requestApplyInsets(probe)
    sendMedia(probe)
  }

  private fun sendInsets(view: View, insets: WindowInsetsCompat, running: List<WindowInsetsAnimationCompat>?) {
    val d = density(view).toDouble()
    val bars =
        insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
    if (running == null) {
      nativeSafeArea(bars.top / d, bars.right / d, bars.bottom / d, bars.left / d)
    }
    val ime = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom / d
    if (running == null && insets.isVisible(WindowInsetsCompat.Type.ime())) {
      keyboardShown = ime
    } else if (ime > keyboardShown) {
      keyboardShown = ime
    }
    if (nativeKeyboardWanted()) {
      nativeKeyboard(ime, if (keyboardShown > 0) minOf(1.0, ime / keyboardShown) else 0.0)
    }
  }

  private fun sendMedia(view: View) {
    val night = view.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
    val scheme =
        when (night) {
          Configuration.UI_MODE_NIGHT_YES -> 2
          Configuration.UI_MODE_NIGHT_NO -> 1
          else -> 0
        }
    val scale =
        try {
          Settings.Global.getFloat(view.context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f)
        } catch (ignored: Throwable) {
          1f
        }
    nativeMedia(scheme, scale == 0f)
  }

  /** A scroll view moved (pixels); one load when no source is used. */
  @JvmStatic
  fun scrolled(view: View, x: Int, y: Int) {
    if (!installed || !nativeSourcesUsed()) {
      return
    }
    val d = density(view).toDouble()
    nativeScrolled(view.id, x / d, y / d)
  }

  /** Native: a view gained or lost a pan (kind 2) or gesture (kind 3) source (any thread). */
  @JvmStatic
  private fun onAttachPan(tag: Int, kind: Int, attach: Boolean) {
    main.post {
      val key = tag.toLong() * 8 + kind
      if (attach) wantedTouch.add(key) else wantedTouch.remove(key)
      attachTouch(tag, kind, attach, 0)
    }
  }

  /** The (tag, kind) sources still wanted: a retry for one detached meanwhile stops. */
  private val wantedTouch = HashSet<Long>()

  private val touchTargets = HashMap<Int, SourceTouchListener>()

  private fun attachTouch(tag: Int, kind: Int, attach: Boolean, attempt: Int) {
    val manager = mounting?.get() ?: return
    val surface = manager.getSurfaceManagerForView(tag)
    val view = if (surface != null && surface.getViewExists(tag)) surface.getView(tag) else null
    if (view == null) {
      // Attached in the commit that creates the view: it mounts in a later frame.
      if (attach && attempt < 120) {
        main.postDelayed(
            {
              if (wantedTouch.contains(tag.toLong() * 8 + kind)) {
                attachTouch(tag, kind, true, attempt + 1)
              }
            },
            16,
        )
      }
      return
    }
    if (kind == KIND_POINTER) {
      view.setOnHoverListener(
          if (!attach) null
          else
              View.OnHoverListener { v, event ->
                val d = v.resources.displayMetrics.density.toDouble()
                val inside = event.actionMasked != MotionEvent.ACTION_HOVER_EXIT
                nativePointed(tag, event.x / d, event.y / d, inside)
                false
              })
      return
    }
    // One listener per view (Android keeps one): it produces whichever sources the view has.
    val listener = touchTargets.getOrPut(tag) { SourceTouchListener(tag) }
    if (kind == KIND_PAN) listener.pan = attach else listener.gesture = attach
    if (listener.pan || listener.gesture) {
      view.setOnTouchListener(listener)
    } else {
      view.setOnTouchListener(null)
      touchTargets.remove(tag)
    }
  }

  private const val KIND_PAN = 2
  private const val KIND_POINTER = 4

  private class SourceTouchListener(private val tag: Int) : View.OnTouchListener {
    var pan = false
    var gesture = false
    private var downX = 0f
    private var downY = 0f
    private var dragging = false
    private var velocity: VelocityTracker? = null
    private var startSpan = 0f
    private var startAngle = 0f
    private var twoFingers = false

    private fun span(event: MotionEvent): Float =
        Math.hypot((event.getX(1) - event.getX(0)).toDouble(), (event.getY(1) - event.getY(0)).toDouble()).toFloat()

    private fun angle(event: MotionEvent): Float =
        Math.toDegrees(Math.atan2((event.getY(1) - event.getY(0)).toDouble(), (event.getX(1) - event.getX(0)).toDouble()))
            .toFloat()

    /** Pinch, rotation and focal point from the first two fingers; one finger is a press at rest. */
    private fun reportGesture(view: View, event: MotionEvent, pressed: Boolean) {
      val d = view.resources.displayMetrics.density.toDouble()
      if (pressed && twoFingers && event.pointerCount >= 2) {
        val scale = if (startSpan > 0f) span(event) / startSpan else 1f
        var rotation = angle(event) - startAngle
        if (rotation > 180f) rotation -= 360f
        if (rotation < -180f) rotation += 360f
        val fx = (event.getX(0) + event.getX(1)) / 2
        val fy = (event.getY(0) + event.getY(1)) / 2
        nativeGestured(tag, scale.toDouble(), rotation.toDouble(), fx / d, fy / d, true, downCount(event))
      } else {
        nativeGestured(tag, 1.0, 0.0, event.x / d, event.y / d, pressed, if (pressed) downCount(event) else 0)
      }
    }

    override fun onTouch(view: View, event: MotionEvent): Boolean {
      if (gesture) {
        when (event.actionMasked) {
          MotionEvent.ACTION_POINTER_DOWN ->
              if (event.pointerCount == 2) {
                twoFingers = true
                startSpan = span(event)
                startAngle = angle(event)
                view.parent?.requestDisallowInterceptTouchEvent(true)
              }
          MotionEvent.ACTION_POINTER_UP -> if (event.pointerCount <= 2) twoFingers = false
          MotionEvent.ACTION_UP,
          MotionEvent.ACTION_CANCEL -> twoFingers = false
        }
        val up = event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL
        reportGesture(view, event, !up)
      }
      if (pan) {
        panTouch(view, event)
      }
      // Kept for the whole gesture (a second finger arrives later); React's taps come from the root, not this view.
      return true
    }

    /** The fingers still down: one that is lifting is in the event but no longer counts. */
    private fun downCount(event: MotionEvent): Int =
        if (event.actionMasked == MotionEvent.ACTION_POINTER_UP || event.actionMasked == MotionEvent.ACTION_UP)
            event.pointerCount - 1
        else event.pointerCount

    /** The centroid of the fingers down, leaving out pointer `skip`, in screen coordinates (the view moves with a drag). */
    private fun centroidOf(event: MotionEvent, skip: Int, out: FloatArray) {
      var x = 0f
      var y = 0f
      var n = 0
      for (i in 0 until event.pointerCount) {
        if (i == skip) continue
        x += event.getX(i)
        y += event.getY(i)
        n++
      }
      val offsetX = event.rawX - event.getX(0)
      val offsetY = event.rawY - event.getY(0)
      out[0] = if (n > 0) offsetX + x / n else event.rawX
      out[1] = if (n > 0) offsetY + y / n else event.rawY
    }

    private fun centroid(event: MotionEvent, out: FloatArray) =
        centroidOf(event, if (event.actionMasked == MotionEvent.ACTION_POINTER_UP) event.actionIndex else -1, out)

    private val point = FloatArray(2)

    private fun trackCentroid(tracker: VelocityTracker, event: MotionEvent) {
      centroid(event, point)
      val screen = MotionEvent.obtain(event)
      screen.setLocation(point[0], point[1])
      tracker.addMovement(screen)
      screen.recycle()
    }

    /** A pan of the fingers' centroid: a finger landing or lifting moves the start, so the translation does not jump. */
    private fun panTouch(view: View, event: MotionEvent) {
      val d = view.resources.displayMetrics.density.toDouble()
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          centroid(event, point)
          downX = point[0]
          downY = point[1]
          dragging = false
          velocity = VelocityTracker.obtain().also { trackCentroid(it, event) }
        }
        MotionEvent.ACTION_POINTER_DOWN,
        MotionEvent.ACTION_POINTER_UP -> {
          // A finger lands or lifts: the centroid moves by the difference, and the start moves with it.
          val all = FloatArray(2)
          centroidOf(event, -1, all)
          centroidOf(event, event.actionIndex, point)
          val sign = if (event.actionMasked == MotionEvent.ACTION_POINTER_DOWN) 1f else -1f
          downX += sign * (all[0] - point[0])
          downY += sign * (all[1] - point[1])
          velocity?.clear()
        }
        MotionEvent.ACTION_MOVE -> {
          val tracker = velocity
          tracker?.let { trackCentroid(it, event) }
          centroid(event, point)
          val dx = point[0] - downX
          val dy = point[1] - downY
          if (!dragging) {
            val slop = ViewConfiguration.get(view.context).scaledTouchSlop
            if (dx * dx + dy * dy < slop * slop) {
              return
            }
            dragging = true
            view.parent?.requestDisallowInterceptTouchEvent(true)
          }
          tracker?.computeCurrentVelocity(1000)
          nativePanned(
              tag,
              dx / d,
              dy / d,
              true,
              (tracker?.xVelocity ?: 0f) / d,
              (tracker?.yVelocity ?: 0f) / d,
              event.pointerCount,
          )
        }
        MotionEvent.ACTION_UP,
        MotionEvent.ACTION_CANCEL -> {
          val tracker = velocity
          tracker?.let { trackCentroid(it, event) }
          tracker?.computeCurrentVelocity(1000)
          if (dragging) {
            centroid(event, point)
            nativePanned(
                tag,
                (point[0] - downX) / d,
                (point[1] - downY) / d,
                false,
                (tracker?.xVelocity ?: 0f) / d,
                (tracker?.yVelocity ?: 0f) / d,
                0,
            )
          }
          tracker?.recycle()
          velocity = null
          dragging = false
        }
      }
    }
  }

  /** Native: something started reading the keyboard (any thread): report where it is now. */
  @JvmStatic
  private fun onKeyboardWanted() {
    main.post { probeView?.get()?.let { ViewCompat.requestApplyInsets(it) } }
  }

  /** Native: a release spring started (any thread). */
  @JvmStatic
  private fun onStartSprings() {
    main.post {
      if (springsRunning) {
        return@post
      }
      springsRunning = true
      lastFrameNanos = 0L
      Choreographer.getInstance().postFrameCallback(springFrame)
    }
  }

  private val springFrame =
      object : Choreographer.FrameCallback {
        override fun doFrame(frameTimeNanos: Long) {
          val dt = if (lastFrameNanos == 0L) 1.0 / 60 else (frameTimeNanos - lastFrameNanos) / 1e9
          lastFrameNanos = frameTimeNanos
          if (nativeStepSprings(dt)) {
            Choreographer.getInstance().postFrameCallback(this)
          } else {
            springsRunning = false
          }
        }
      }
}
