/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.common

import android.os.Looper
import com.facebook.proguard.annotations.DoNotStrip
import com.facebook.react.BuildConfig

/**
 * Loom: the Android stack sampler of the main-thread jank reporter (JankReporter.cpp, shared with
 * iOS). While a task is over budget the watchdog thread asks for the main thread's stack; iOS samples
 * its native stack the same way (RCTLoomDisplayLink.mm). Debug builds only.
 */
@DoNotStrip
public object JankReporterSupport {
  private val boilerplate =
      arrayOf(
          "android.os.Looper",
          "android.os.Handler",
          "android.os.MessageQueue",
          "android.view.Choreographer",
          "android.app.ActivityThread",
          "com.android.internal.os",
          "java.lang.reflect",
          "dalvik.system",
          "java.lang.Thread",
          "com.facebook.jni",
          "com.facebook.react.bridge.queue.MessageQueueThreadHandler",
          "com.facebook.react.bridge.queue.MessageQueueThreadImpl",
          "com.facebook.react.bridge.GuardedRunnable",
          "com.facebook.react.bridge.ReactContext",
          "androidx.core.os",
      )

  /**
   * The main thread's top frames with the Looper/Handler/Choreographer plumbing removed. Called from
   * the watchdog thread; empty when the main thread is only in the plumbing (inside JS or C++).
   */
  @JvmStatic
  @DoNotStrip
  public fun mainThreadStack(): String {
    if (!BuildConfig.DEBUG) return ""
    val trace = Looper.getMainLooper().thread.stackTrace
    val frames = ArrayList<String>(5)
    for (e in trace) {
      val cls = e.className
      if (boilerplate.any { cls.startsWith(it) }) continue
      frames.add("    " + e.toString())
      if (frames.size == 5) break
    }
    return frames.joinToString("\n")
  }
}
