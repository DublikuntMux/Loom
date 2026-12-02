/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.runtime

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.graphics.Paint
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.text.StaticLayout
import android.text.TextPaint
import com.facebook.react.fabric.LoomTextWarm
import com.facebook.react.soloader.OpenSourceMergedSoMapping
import com.facebook.soloader.SoLoader

/**
 * Loom: loads React Native's native libraries on a background thread from the moment the process starts, before
 * `Application.onCreate`, so `loadReactNative` finds them loaded instead of loading them on the main thread.
 *
 * Android creates content providers before `Application.onCreate`. SoLoader is initialized here as
 * `loadReactNative` does it (the app's later `SoLoader.init` call keeps its own mapping and returns), and the
 * libraries load in the order `DefaultNewArchitectureEntryPoint.load` asks for them, then the text engine is warmed and
 * text saved for the current configuration is laid out again (`LoomTextWarm`).
 * SoLoader loads each library once however many threads ask, so a library still loading when the main thread needs it
 * is waited for, not loaded twice.
 */
public class LoomNativePreload : ContentProvider() {
  override fun onCreate(): Boolean {
    val context = context ?: return false
    try {
      SoLoader.init(context, OpenSourceMergedSoMapping)
    } catch (ignored: Throwable) {
      return false
    }
    Thread(
            {
              for (library in LIBRARIES) {
                try {
                  SoLoader.loadLibrary(library)
                } catch (ignored: Throwable) {}
              }
              try {
                warmText()
                LoomTextWarm.onNativeReady(context)
              } catch (ignored: Throwable) {}
            },
            "LoomNativePreload",
        )
        .start()
    return true
  }

  override fun query(
      uri: Uri,
      projection: Array<String>?,
      selection: String?,
      selectionArgs: Array<String>?,
      sortOrder: String?,
  ): Cursor? = null

  override fun getType(uri: Uri): String? = null

  override fun insert(uri: Uri, values: ContentValues?): Uri? = null

  override fun delete(uri: Uri, selection: String?, selectionArgs: Array<String>?): Int = 0

  override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<String>?): Int = 0

  /**
   * The first text laid out in a weight, or with emoji, sets up that font in the platform's text
   * engine, a few milliseconds each on low-end phones. Those caches are process-wide, so building one
   * layout per weight here takes that setup off the first render's text measurement.
   */
  private fun warmText() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
      return
    }
    for (weight in 100..900 step 100) {
      val paint = TextPaint(Paint.ANTI_ALIAS_FLAG)
      paint.typeface = Typeface.create(Typeface.DEFAULT, weight, false)
      StaticLayout.Builder.obtain(TEXT_SAMPLE, 0, TEXT_SAMPLE.length, paint, Int.MAX_VALUE).build()
    }
  }

  private companion object {
    private val LIBRARIES = arrayOf("react_featureflagsjni", "react_newarchdefaults", "appmodules")
    private const val TEXT_SAMPLE = "Aa 0123 😂"
  }
}
