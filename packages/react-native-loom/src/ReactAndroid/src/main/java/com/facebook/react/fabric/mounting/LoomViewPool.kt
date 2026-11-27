/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.fabric.mounting

import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.views.text.PreparedLayoutTextView
import com.facebook.react.views.view.ReactViewGroup
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/**
 * Loom: bare `ReactViewGroup`s and `PreparedLayoutTextView`s (`RCTText` under Loom) built on a background thread while the UI thread
 * applies a big batch. The constructor is a large share of a create (about 95 µs for a text view on
 * a low-end phone) and touches no window or hierarchy, so it can run off the UI thread; the
 * managers' `createViewInstance` take a built view when one is ready and construct their own
 * otherwise. Ids, props and state still go on the UI thread, exactly as for a view the manager
 * constructed itself.
 */
internal object LoomViewPool {
  private class Pool(val context: ThemedReactContext) {
    val ready = ConcurrentLinkedQueue<ReactViewGroup>()
    val readyText = ConcurrentLinkedQueue<PreparedLayoutTextView>()
    /** Creates the UI thread has not reached yet; the builder stops when the ready views cover it. */
    val wanted = AtomicInteger()
    val wantedText = AtomicInteger()
    /** Sizes of the two queues: `ConcurrentLinkedQueue.size` walks the whole queue. */
    val readyCount = AtomicInteger()
    val readyTextCount = AtomicInteger()
    @Volatile var released = false
  }

  private val pools = ConcurrentHashMap<Int, Pool>()
  private val builder = Executors.newSingleThreadExecutor { r -> Thread(r, "loom-view-pool").also { it.isDaemon = true } }

  /** UI thread: `views` plain views and `texts` text views are about to be created for the surface. */
  fun prewarm(surfaceId: Int, context: ThemedReactContext, views: Int, texts: Int) {
    val pool = pools.getOrPut(surfaceId) { Pool(context) }
    if (pool.released) return
    pool.wanted.addAndGet(views)
    pool.wantedText.addAndGet(texts)
    builder.execute {
      // Alternate the two kinds: a batch interleaves them (a row and its labels), so the UI thread
      // finds both kinds ready from its first creates on.
      while (!pool.released) {
        val needView = pool.wanted.get() > pool.readyCount.get()
        val needText = pool.wantedText.get() > pool.readyTextCount.get()
        if (!needView && !needText) break
        if (needView) {
          pool.ready.add(ReactViewGroup(pool.context))
          pool.readyCount.incrementAndGet()
        }
        if (needText) {
          pool.readyText.add(PreparedLayoutTextView(pool.context))
          pool.readyTextCount.incrementAndGet()
        }
      }
    }
  }

  /** UI thread, where the manager would construct a view. */
  fun take(surfaceId: Int): ReactViewGroup? {
    val pool = pools[surfaceId] ?: return null
    if (pool.wanted.get() > 0) pool.wanted.decrementAndGet()
    return pool.ready.poll()?.also { pool.readyCount.decrementAndGet() }
  }

  /** UI thread, where the text manager would construct a view. */
  fun takeText(surfaceId: Int): PreparedLayoutTextView? {
    val pool = pools[surfaceId] ?: return null
    if (pool.wantedText.get() > 0) pool.wantedText.decrementAndGet()
    return pool.readyText.poll()?.also { pool.readyTextCount.decrementAndGet() }
  }

  fun release(surfaceId: Int) {
    pools.remove(surfaceId)?.let {
      it.released = true
      it.ready.clear()
      it.readyText.clear()
    }
  }
}
