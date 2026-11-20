/*
 * Loom: the size a Modal's dialog is given for its first layout, before the dialog reports its own.
 */
package com.facebook.react.fabric

import android.app.Activity
import android.graphics.Rect
import android.os.Build
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.facebook.react.uimanager.DisplayMetricsHolder
import com.facebook.react.uimanager.PixelUtil.pxToDp
import com.facebook.react.views.view.isEdgeToEdgeFeatureFlagOn
import java.util.concurrent.ConcurrentHashMap

internal object LoomModalSeedSize {
  /**
   * Everything the size depends on. A change in any of these (rotation, split screen or freeform
   * resizing, a bar hidden, a different cutout, edge-to-edge turned on) is a different key, so a
   * size learned for another configuration is never reused.
   */
  private data class Key(
      val statusBarTranslucent: Boolean,
      val navigationBarTranslucent: Boolean,
      val edgeToEdge: Boolean,
      val widthPx: Int,
      val heightPx: Int,
      val left: Int,
      val top: Int,
      val right: Int,
      val bottom: Int,
  )

  /** The sizes dialogs reported for a key, in dp: what the next Modal of that kind starts from. */
  private val learned = ConcurrentHashMap<Key, Long>()

  private fun keyOf(
      activity: Activity?,
      statusBarTranslucent: Boolean,
      navigationBarTranslucent: Boolean,
  ): Key? {
    val decor = activity?.window?.decorView ?: return null
    val rootInsets = ViewCompat.getRootWindowInsets(decor) ?: return null
    // The dialog is a window of the same task as the activity, so it is as large as the activity's
    // window: the whole display, or the part of it a split-screen or freeform window has.
    val bounds =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          activity.windowManager.currentWindowMetrics.bounds
        } else {
          val metrics = DisplayMetricsHolder.getScreenDisplayMetrics()
          Rect(0, 0, metrics.widthPixels, metrics.heightPixels)
        }
    // What a dialog that keeps clear of the system bars is padded by, on every side: in landscape
    // the navigation bar can be at the side, and a cutout takes space on whichever edge it is.
    val insets =
        rootInsets.getInsets(
            WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
    return Key(
        statusBarTranslucent,
        navigationBarTranslucent,
        isEdgeToEdgeFeatureFlagOn,
        bounds.width(),
        bounds.height(),
        insets.left,
        insets.top,
        insets.right,
        insets.bottom,
    )
  }

  /** The size to start a Modal with, in dp, encoded as DisplayMetricsHolder encodes it; 0 if unknown. */
  @JvmStatic
  fun compute(
      activity: Activity?,
      statusBarTranslucent: Boolean,
      navigationBarTranslucent: Boolean,
  ): Long {
    val key = keyOf(activity, statusBarTranslucent, navigationBarTranslucent) ?: return 0
    learned[key]?.let {
      return it
    }
    // With edge-to-edge on, the dialog's window draws under every bar whatever its props say (React
    // Native's `disableEdgeToEdge` does not apply then). Otherwise it keeps clear of the bars it is
    // not translucent under: a status-bar translucent dialog draws under the top inset only, and a
    // navigation-bar translucent one is edge to edge on every side.
    val fullScreen = key.edgeToEdge || navigationBarTranslucent
    val left = if (fullScreen) 0 else key.left
    val right = if (fullScreen) 0 else key.right
    val top = if (fullScreen || statusBarTranslucent) 0 else key.top
    val bottom = if (fullScreen) 0 else key.bottom
    return DisplayMetricsHolder.encodeFloatsToLong(
        (key.widthPx - left - right).toFloat().pxToDp(),
        (key.heightPx - top - bottom).toFloat().pxToDp(),
    )
  }

  /** A dialog reported its real size (dp): remember it for its key. */
  @JvmStatic
  fun learn(
      activity: Activity?,
      statusBarTranslucent: Boolean,
      navigationBarTranslucent: Boolean,
      width: Float,
      height: Float,
  ) {
    val key = keyOf(activity, statusBarTranslucent, navigationBarTranslucent) ?: return
    // The few configurations an app moves between; a long session of rotating never grows it far.
    if (learned.size > 32) learned.clear()
    learned[key] = DisplayMetricsHolder.encodeFloatsToLong(width, height)
  }
}
