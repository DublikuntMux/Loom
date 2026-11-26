/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.fabric;

import androidx.annotation.UiThread;

/**
 * Loom: "the first replayed frame is on screen". A native splash screen (of any library) can hide
 * itself here instead of waiting for JavaScript, because the replayed tree is already drawn.
 *
 * <p>Fires at most once per process, on the UI thread, and only when a snapshot replay actually
 * produced a commit. Registering after it fired calls the listener immediately, so a late adapter
 * still hides its splash. Nothing is allocated when the listener list is empty.
 */
public final class LoomSnapshotEvents {
  private LoomSnapshotEvents() {}

  public interface FirstFrameListener {
    @UiThread
    void onFirstReplayedFrame();
  }

  private static FirstFrameListener sListener;
  private static boolean sFired;
  private static volatile String sLaunchKey;

  /**
   * Names this launch for first-screen snapshots (for example the route a deep link opens), so each
   * launch screen keeps its own snapshot. Call it before the first surface starts, for instance in
   * the Activity before {@code super.onCreate}. Without it the launch key is the Intent's data URI,
   * else "default".
   */
  public static void setLaunchKey(String launchKey) {
    sLaunchKey = launchKey;
  }

  /** The key set by {@link #setLaunchKey}, or null. */
  public static String getLaunchKey() {
    return sLaunchKey;
  }

  /** Deletes every stored snapshot (a logout, or content the app knows changed). */
  public static void clearAll(android.content.Context context) {
    java.io.File[] files =
        new java.io.File(context.getFilesDir(), "loom-snapshots").listFiles();
    if (files != null) {
      for (java.io.File file : files) {
        file.delete();
      }
    }
    FabricUIManager.loomSnapshotClearAll();
  }

  /** Registers the listener; if the first replayed frame already happened, it is called at once. */
  @UiThread
  public static void addFirstFrameListener(FirstFrameListener listener) {
    if (listener == null) {
      return;
    }
    synchronized (LoomSnapshotEvents.class) {
      sListener = listener;
      if (!sFired) {
        return;
      }
    }
    listener.onFirstReplayedFrame();
  }

  /** Called by the mounting layer once a replayed batch has been applied. */
  @UiThread
  public static void fireFirstReplayedFrame() {
    FirstFrameListener listener;
    synchronized (LoomSnapshotEvents.class) {
      if (sFired) {
        return;
      }
      sFired = true;
      listener = sListener;
    }
    if (listener != null) {
      listener.onFirstReplayedFrame();
    }
  }
}
