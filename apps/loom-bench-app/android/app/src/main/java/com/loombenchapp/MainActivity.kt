package com.loombenchapp

import android.os.Build
import android.os.Bundle
import android.view.MotionEvent
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultReactActivityDelegate

class MainActivity : ReactActivity() {

  override fun getMainComponentName(): String = "LoomBenchApp"

  override fun createReactActivityDelegate(): ReactActivityDelegate =
      DefaultReactActivityDelegate(this, mainComponentName)

  override fun onCreate(savedInstanceState: Bundle?) {
    // The launch request (deep link or extras) must be known before JS reads its config.
    BenchProbe.intent = intent
    BenchProbe.variant = BuildConfig.BENCH_VARIANT
    BenchProbe.loom = BuildConfig.BENCH_LOOM
    BenchProbe.jsOnMain = BuildConfig.BENCH_JS_ON_MAIN
    super.onCreate(savedInstanceState)
    BenchProbe.attach(this)
    val hz = if (Build.VERSION.SDK_INT >= 30) display?.refreshRate else null
    BenchProbe.setRefreshRate(hz ?: 60f)
  }

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    BenchProbe.onTouch(event)
    return super.dispatchTouchEvent(event)
  }
}
