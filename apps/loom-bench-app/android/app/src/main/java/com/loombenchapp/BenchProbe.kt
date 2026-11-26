package com.loombenchapp

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Debug
import android.os.Handler
import android.os.HandlerThread
import android.os.Process
import android.os.SystemClock
import android.util.Log
import android.view.FrameMetrics
import android.view.MotionEvent
import android.view.View
import android.view.ViewTreeObserver
import com.facebook.react.uimanager.util.ReactFindViewUtil
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/**
 * Native measurement for the real-world benchmark (see bench/run.js and src/bench/probe.ts).
 *
 * Every timestamp is milliseconds since the process was forked, on SystemClock.uptimeMillis(), the
 * time base of MotionEvent.getEventTime(). Lines go to logcat, tag LoomBench:
 *
 *   mark <name> id=<id> t=<ms>          a JS-requested point (taken on the calling thread)
 *   arm id=<id> t=<ms>                  the probe now watches for the view nativeID bench-ready:<id>
 *   content_in_window id=<id> t=<ms>    first pre-draw in which that view is attached and laid out
 *   content_drawn id=<id> t=<ms>        the draw pass that includes it
 *   frame_committed id=<id> t=<ms>      the end of the frame that holds that draw (FrameMetrics:
 *                                       intended vsync + total duration), i.e. handed to the display
 *   down t=<ms>                         every ACTION_DOWN (event time)
 *   frames label=.. n=.. p50=.. ..      frame statistics of a window
 *   cpu label=.. mainMs=.. jsMs=..      per-thread CPU time of a window (schedstat)
 *   mem label=.. pssKb=.. ..            memory sample
 *
 * Display-callback "displayed" marks were misleading in the Notesnook work; draw and commit marks
 * were the reliable ones, so those are what is reported.
 */
object BenchProbe {
  private const val TAG = "LoomBench"

  @Volatile var intent: Intent? = null
  var variant: String = ""
  var jsOnMain: Boolean = false
  var loom: Boolean = false

  private val processStart = Process.getStartUptimeMillis()
  private val armed = ConcurrentHashMap.newKeySet<String>()
  private val awaitingCommit = ConcurrentHashMap<String, Long>() // id -> drawn time (nanoTime)
  private var clockOffsetNs = 0L // nanoTime - uptime*1e6, to read FrameMetrics' monotonic stamps
  private var frameThread: HandlerThread? = null

  fun since(): Long = SystemClock.uptimeMillis() - processStart

  fun line(text: String) {
    Log.i(TAG, text)
  }

  // Each JS/native mark is also a zero-length trace section, so it lines up with the other sections.
  fun mark(name: String, id: String) {
    android.os.Trace.beginSection("lb.mark $name")
    android.os.Trace.endSection()
    line("mark $name id=$id t=${since()}")
  }

  fun arm(id: String) {
    if (armed.add(id)) {
      line("arm id=$id t=${since()}")
    }
  }

  /** The launch request: deep link (loombench://screen/<id>, loombench://suite/<id>) or extras. */
  fun config(): JSONObject {
    val i = intent
    val out = JSONObject()
    val data: Uri? = i?.data
    var screen = i?.getStringExtra("screen")
    var suite = i?.getStringExtra("suite")
    if (data != null && data.scheme == "loombench") {
      val id = data.path?.trim('/')?.takeIf { it.isNotEmpty() }
      when (data.host) {
        "screen" -> screen = screen ?: id
        "suite" -> suite = suite ?: id
      }
    }
    out.put("screen", screen)
    out.put("suite", suite)
    out.put("server", i?.getStringExtra("server") ?: data?.getQueryParameter("server") ?: "http://localhost:8099")
    out.put("network", i?.getStringExtra("network") ?: data?.getQueryParameter("network") ?: "fast")
    out.put("nocache", i?.getBooleanExtra("nocache", false) ?: false)
    out.put("plainImages", i?.getBooleanExtra("plainImages", false) ?: false)
    out.put("holdMs", i?.getIntExtra("holdMs", 0) ?: 0)
    out.put("snapshotVariant", i?.getIntExtra("snapshotVariant", 0) ?: 0)
    // Bench-only, as on iOS: render the chats list without LoomShell / keep a LoomShell not ready.
    out.put("noShell", i?.getBooleanExtra("noShell", false) ?: false)
    out.put("shellHoldMs", i?.getIntExtra("shellHoldMs", 0) ?: 0)
    // The checker launches with this so presence is deterministic across arms.
    out.put("freezePresence", i?.getBooleanExtra("freezePresence", false) ?: false)
    out.put("variant", variant)
    out.put("jsOnMain", jsOnMain)
    out.put("loom", loom)
    out.put("platform", "android")
    return out
  }

  /**
   * `--ei jsprofile <ms>` (with optional `--ei jsprofileDelay <ms>`, default 2000): samples the
   * JavaScript stack with Hermes's sampling profiler for that window and writes a Chrome trace to
   * the app's external files dir (`.../files/jsprofile.json`), which `adb pull` reads on a release
   * build. Bench-only; does nothing without the extra. Summarize with bench/jsprofile-report.py.
   */
  private fun maybeProfileJs(activity: Activity) {
    val durationMs = activity.intent.getIntExtra("jsprofile", 0)
    if (durationMs <= 0) return
    val delayMs = activity.intent.getIntExtra("jsprofileDelay", 2000).toLong()
    val out = java.io.File(activity.getExternalFilesDir(null), "jsprofile.json")
    val handler = android.os.Handler(android.os.Looper.getMainLooper())
    handler.postDelayed(
        {
          com.facebook.hermes.instrumentation.HermesSamplingProfiler.enable()
          Log.i(TAG, "jsprofile start")
          handler.postDelayed(
              {
                com.facebook.hermes.instrumentation.HermesSamplingProfiler.disable()
                com.facebook.hermes.instrumentation.HermesSamplingProfiler.dumpSampledTraceToFile(
                    out.absolutePath)
                Log.i(TAG, "jsprofile written ${out.absolutePath}")
              },
              durationMs.toLong())
        },
        delayMs)
  }

  fun attach(activity: Activity) {
    maybeProfileJs(activity)
    val root = activity.window.decorView
    clockOffsetNs = System.nanoTime() - SystemClock.uptimeMillis() * 1_000_000L
    root.viewTreeObserver.addOnPreDrawListener(
        object : ViewTreeObserver.OnPreDrawListener {
          override fun onPreDraw(): Boolean {
            onPreDraw(root)
            return true
          }
        })
    val thread = HandlerThread("bench-frames").also { it.start() }
    frameThread = thread
    activity.window.addOnFrameMetricsAvailableListener(
        { _, metrics, _ -> onFrame(metrics) }, Handler(thread.looper))
  }

  fun onTouch(event: MotionEvent) {
    if (event.actionMasked == MotionEvent.ACTION_DOWN) {
      line("down t=${event.eventTime - processStart}")
      synchronized(windows) {
        for (w in windows.values) {
          if (w.pendingTouch) {
            w.pendingTouch = false
            w.begin()
          }
        }
      }
    }
  }

  // ---- content marks -----------------------------------------------------------------------------

  private fun onPreDraw(root: View) {
    if (armed.isEmpty()) {
      return
    }
    for (id in armed.toList()) {
      val view = ReactFindViewUtil.findView(root, "bench-ready:$id") ?: continue
      if (view.width <= 0 || !view.isAttachedToWindow) {
        continue
      }
      armed.remove(id)
      line("content_in_window id=$id t=${since()}")
      // The draw pass of this same frame: OnDraw runs right after pre-draw.
      val vto = view.viewTreeObserver
      vto.addOnDrawListener(
          object : ViewTreeObserver.OnDrawListener {
            override fun onDraw() {
              line("content_drawn id=$id t=${since()}")
              awaitingCommit[id] = System.nanoTime()
              view.post { view.viewTreeObserver.removeOnDrawListener(this) }
            }
          })
      view.invalidate()
    }
  }

  // ---- frames ------------------------------------------------------------------------------------

  private class Window(val label: String, var pendingTouch: Boolean) {
    val durations = ArrayList<Double>()
    var missed = 0
    var cpuBase: Map<Int, Long> = emptyMap()
    var startedAt = 0L
    var active = false

    fun begin() {
      active = true
      startedAt = SystemClock.uptimeMillis()
      cpuBase = cpuSnapshot().first
      line("window_start label=$label t=${since()}")
    }
  }

  private val windows = LinkedHashMap<String, Window>()
  private var budgetMs = 1000.0 / 60

  fun setRefreshRate(hz: Float) {
    if (hz > 1f) budgetMs = 1000.0 / hz
  }

  private fun onFrame(m: FrameMetrics) {
    val totalMs = m.getMetric(FrameMetrics.TOTAL_DURATION) / 1e6
    val vsync = m.getMetric(FrameMetrics.INTENDED_VSYNC_TIMESTAMP)
    val end = vsync + m.getMetric(FrameMetrics.TOTAL_DURATION)
    if (awaitingCommit.isNotEmpty()) {
      for ((id, drawnNs) in awaitingCommit.entries.toList()) {
        if (end >= drawnNs && vsync <= drawnNs + 1_000_000L) {
          awaitingCommit.remove(id)
          line("frame_committed id=$id t=${(end - clockOffsetNs) / 1_000_000L - processStart}")
        }
      }
    }
    synchronized(windows) {
      for (w in windows.values) {
        if (w.active) {
          w.durations.add(totalMs)
          if (totalMs > budgetMs * 1.2) w.missed++
        }
      }
    }
  }

  fun windowStart(label: String, onTouch: Boolean) {
    // Zero-length marks bracket each measured window in the system trace (analysis of main-thread CPU).
    android.os.Trace.beginSection("lb.window+ $label"); android.os.Trace.endSection()
    val w = Window(label, onTouch)
    synchronized(windows) { windows[label] = w }
    if (!onTouch) w.begin()
  }

  fun windowStop(label: String) {
    android.os.Trace.beginSection("lb.window- $label"); android.os.Trace.endSection()
    val w = synchronized(windows) { windows.remove(label) } ?: return
    val d = w.durations.sorted()
    fun q(p: Double): Double = if (d.isEmpty()) 0.0 else d[((d.size - 1) * p).toInt()]
    val over32 = d.count { it >= 32.0 }
    line(
        "frames label=$label n=${d.size} p50=${"%.1f".format(q(0.5))} p90=${"%.1f".format(q(0.9))} " +
            "p99=${"%.1f".format(q(0.99))} max=${"%.1f".format(d.lastOrNull() ?: 0.0)} over32=$over32 " +
            "missed=${w.missed} budget=${"%.2f".format(budgetMs)} windowMs=${SystemClock.uptimeMillis() - w.startedAt}")
    val (now, names) = cpuSnapshot()
    var main = 0L
    var js = 0L
    var total = 0L
    for ((tid, ns) in now) {
      val delta = ns - (w.cpuBase[tid] ?: 0L)
      total += delta
      val name = names[tid] ?: ""
      if (tid == Process.myPid()) main += delta
      else if (Regex("mqt_v_js|mqt_js|JavaScript|loom-js").containsMatchIn(name)) js += delta
    }
    line("cpu label=$label mainMs=${main / 1_000_000} jsMs=${js / 1_000_000} totalMs=${total / 1_000_000}")
  }

  // CPU time per thread in ns (schedstat), plus thread names.
  private fun cpuSnapshot(): Pair<Map<Int, Long>, Map<Int, String>> {
    val times = HashMap<Int, Long>()
    val names = HashMap<Int, String>()
    File("/proc/self/task").listFiles()?.forEach { dir ->
      val tid = dir.name.toIntOrNull() ?: return@forEach
      runCatching {
        times[tid] = File(dir, "schedstat").readText().split(" ")[0].toLong()
        names[tid] = File(dir, "comm").readText().trim()
      }
    }
    return Pair(times, names)
  }

  fun memory(label: String) {
    val info = Debug.MemoryInfo()
    Debug.getMemoryInfo(info)
    val rt = Runtime.getRuntime()
    line(
        "mem label=$label pssKb=${info.totalPss} nativeKb=${Debug.getNativeHeapAllocatedSize() / 1024} " +
            "javaKb=${(rt.totalMemory() - rt.freeMemory()) / 1024} t=${since()}")
  }
}
