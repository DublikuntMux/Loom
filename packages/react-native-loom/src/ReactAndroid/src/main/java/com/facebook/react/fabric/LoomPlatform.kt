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
import android.view.ViewConfiguration
import android.view.ViewGroup
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsAnimationCompat
import androidx.core.view.WindowInsetsCompat
import com.facebook.react.fabric.mounting.MountingManager
import java.lang.ref.WeakReference

/**
 * Loom's Android entry points for native sources and style conditions: the window's safe area and keyboard (from a
 * 0x0 probe view in the activity's content, so the app's own inset listeners are untouched), light/dark and reduce
 * motion, scroll offsets, pans with release velocity, and the frame loop of release springs. Values are in dp.
 */
internal object LoomPlatform {
  @JvmStatic private external fun nativeInstall()

  /** The view apply, debug builds only: the jank reporter times it and the frame monitor counts it as mount. */
  @JvmStatic external fun nativeJankApplyBegin()

  @JvmStatic external fun nativeJankApplyEnd()

  @JvmStatic private external fun nativeFramesResumed()

  @JvmStatic private external fun nativeSafeArea(top: Double, right: Double, bottom: Double, left: Double)

  @JvmStatic private external fun nativeKeyboard(height: Double, progress: Double)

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
  private external fun nativePanned(tag: Int, x: Double, y: Double, active: Boolean, vx: Double, vy: Double)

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

  private fun viewFor(tag: Int): View? {
    val surface = mounting?.get()?.getSurfaceManagerForView(tag) ?: return null
    return if (surface.getViewExists(tag)) surface.getView(tag) else null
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
    if (nativeSourcesUsed()) {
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
  private fun onAttachPan(tag: Int, attach: Boolean) {
    main.post { attachPan(tag, attach, 0) }
  }

  private fun attachPan(tag: Int, attach: Boolean, attempt: Int) {
    val manager = mounting?.get() ?: return
    val surface = manager.getSurfaceManagerForView(tag)
    val view = if (surface != null && surface.getViewExists(tag)) surface.getView(tag) else null
    if (view == null) {
      // Attached in the commit that creates the view: it mounts in a later frame.
      if (attach && attempt < 10) {
        main.postDelayed({ attachPan(tag, true, attempt + 1) }, 16)
      }
      return
    }
    view.setOnTouchListener(if (attach) PanListener(tag) else null)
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

    /** In screen coordinates: the view moves with the finger, so its local coordinates barely change. */
    private fun track(tracker: VelocityTracker, event: MotionEvent) {
      val screen = MotionEvent.obtain(event)
      screen.setLocation(point[0], point[1])
      tracker.addMovement(screen)
      screen.recycle()
    }

    override fun onTouch(view: View, event: MotionEvent): Boolean {
      val d = view.resources.displayMetrics.density.toDouble()
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          downX = event.rawX
          downY = event.rawY
          dragging = false
          velocity = VelocityTracker.obtain().also { track(it, event) }
        }
        MotionEvent.ACTION_MOVE -> {
          velocity?.let { track(it, event) }
          val dx = event.rawX - downX
          val dy = event.rawY - downY
          if (!dragging) {
            val slop = ViewConfiguration.get(view.context).scaledTouchSlop
            if (dx * dx + dy * dy < slop * slop) {
              return
            }
            dragging = true
            view.parent?.requestDisallowInterceptTouchEvent(true)
          }
          nativePanned(tag, dx / d, dy / d, true, 0.0, 0.0)
        }
        MotionEvent.ACTION_UP,
        MotionEvent.ACTION_CANCEL -> {
          val tracker = velocity
          tracker?.let { trackCentroid(it, event) }
          tracker?.computeCurrentVelocity(1000)
          if (dragging) {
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
