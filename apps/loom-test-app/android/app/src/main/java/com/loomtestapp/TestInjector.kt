package com.loomtestapp

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import android.view.ViewGroup

/**
 * Debug entry for device checks that adb cannot do without root: a two-finger pinch and a mouse hover, dispatched to the
 * window as real MotionEvents. `adb shell am broadcast -a com.loomtestapp.INJECT --es kind pinch --ei x 124 --ei y 874`
 * (kind: pinch, hover).
 */
object TestInjector {
  private val main = Handler(Looper.getMainLooper())

  fun register(activity: Activity) {
    val receiver =
        object : BroadcastReceiver() {
          override fun onReceive(context: Context, intent: Intent) {
            val x = intent.getIntExtra("x", 0).toFloat()
            val y = intent.getIntExtra("y", 0).toFloat()
            when (intent.getStringExtra("kind")) {
              "pinch" -> pinch(activity, x, y)
              "hover" -> hover(activity, x, y)
            }
          }
        }
    val filter = IntentFilter("com.loomtestapp.INJECT")
    if (Build.VERSION.SDK_INT >= 33) {
      activity.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED)
    } else {
      activity.registerReceiver(receiver, filter)
    }
  }

  private fun touch(
      down: Long,
      time: Long,
      action: Int,
      points: List<Pair<Float, Float>>,
  ): MotionEvent {
    val props =
        Array(points.size) { i -> MotionEvent.PointerProperties().apply { id = i; toolType = MotionEvent.TOOL_TYPE_FINGER } }
    val coords =
        Array(points.size) { i -> MotionEvent.PointerCoords().apply { x = points[i].first; y = points[i].second; pressure = 1f; size = 1f } }
    return MotionEvent.obtain(down, time, action, points.size, props, coords, 0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_TOUCHSCREEN, 0)
  }

  /** Two fingers move apart horizontally from 40 to 140 px either side of (x, y): a pinch out. */
  private fun pinch(activity: Activity, x: Float, y: Float) {
    val root = activity.window.decorView as ViewGroup
    val down = SystemClock.uptimeMillis()
    val frames = ArrayList<MotionEvent>()
    val at = { d: Float -> listOf(Pair(x - d, y), Pair(x + d, y)) }
    frames.add(touch(down, down, MotionEvent.ACTION_DOWN, at(40f).take(1)))
    frames.add(touch(down, down + 16, MotionEvent.ACTION_POINTER_DOWN or (1 shl MotionEvent.ACTION_POINTER_INDEX_SHIFT), at(40f)))
    for (i in 1..12) {
      frames.add(touch(down, down + 16 + i * 16L, MotionEvent.ACTION_MOVE, at(40f + i * 8f)))
    }
    frames.add(touch(down, down + 300, MotionEvent.ACTION_POINTER_UP or (1 shl MotionEvent.ACTION_POINTER_INDEX_SHIFT), at(136f)))
    frames.add(touch(down, down + 316, MotionEvent.ACTION_UP, at(136f).take(1)))
    frames.forEachIndexed { index, event ->
      main.postDelayed({ root.dispatchTouchEvent(event); event.recycle() }, index * 16L)
    }
  }

  /** A mouse enters the view at (x, y), moves 30 px, and leaves. */
  private fun hover(activity: Activity, x: Float, y: Float) {
    val root = activity.window.decorView as ViewGroup
    val method = ViewGroup::class.java.getDeclaredMethod("dispatchHoverEvent", MotionEvent::class.java)
    method.isAccessible = true
    val start = SystemClock.uptimeMillis()
    val steps = listOf(
        MotionEvent.ACTION_HOVER_ENTER to Pair(x, y),
        MotionEvent.ACTION_HOVER_MOVE to Pair(x + 15, y),
        MotionEvent.ACTION_HOVER_MOVE to Pair(x + 30, y),
        MotionEvent.ACTION_HOVER_EXIT to Pair(x + 30, y),
    )
    steps.forEachIndexed { index, (action, point) ->
      main.postDelayed({
        val event = MotionEvent.obtain(start, SystemClock.uptimeMillis(), action, point.first, point.second, 0)
        event.source = InputDevice.SOURCE_MOUSE
        method.invoke(root, event)
        event.recycle()
      }, index * 50L)
    }
  }
}
