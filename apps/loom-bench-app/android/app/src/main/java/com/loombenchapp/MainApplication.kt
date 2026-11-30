package com.loombenchapp

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    android.os.Trace.beginSection("lb.app.reactHost.create")
    try {
      getDefaultReactHost(
        context = applicationContext,
        packageList =
          PackageList(this).packages.apply {
            add(BenchProbePackage())
          },
      )
    } finally {
      android.os.Trace.endSection()
    }
  }

  override fun onCreate() {
    android.os.Trace.beginSection("lb.app.onCreate")
    try {
      super.onCreate()
      BenchProbe.watchStartup()
      android.os.Trace.beginSection("lb.app.loadReactNative")
      try {
        loadReactNative(this)
      } finally {
        android.os.Trace.endSection()
      }
    } finally {
      android.os.Trace.endSection()
    }
  }
}
