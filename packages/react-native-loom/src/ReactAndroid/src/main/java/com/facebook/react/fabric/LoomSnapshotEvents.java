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
