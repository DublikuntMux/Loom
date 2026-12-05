/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#pragma once

// Loom: long main-thread frames in any build, opt-in at runtime (`LoomPerformance.start`). The platform calls
// `onFrame` from its display link; work on the UI thread is attributed to a phase by `LoomFramePhase` scopes. While
// the monitor is off a scope is one relaxed atomic load and nothing else.

#include <atomic>
#include <chrono>
#include <cstdint>
#include <functional>
#include <mutex>
#include <string>
#include <vector>

namespace facebook::react {

/**
 * One display link for Loom's per-frame work (the frame monitor, `transition` styles). The platform runs its display
 * link only while someone is subscribed, and calls `tick` from it on the UI thread.
 */
class LoomDisplayLink {
 public:
  /** Starts (`true`) or stops (`false`) the platform's display link. Registered once by the platform. */
  using Driver = void (*)(bool run);
  static void setDriver(Driver driver);
  /** False when no platform driver is registered: nothing gets frames there. */
  static bool hasDriver();

  /** `callback(timestampSeconds)` on the UI thread every frame until removed. Any thread. */
  static uint64_t add(std::function<void(double)> callback);
  static void remove(uint64_t id);
  /** The platform, from its display link on the UI thread. */
  static void tick(double timestampSeconds);
};

enum class LoomPhase : uint8_t { JavaScript, Commit, Mount, Replay, Count };

struct LoomLongFrame {
  /** Milliseconds since the monitor started, at the end of the frame. */
  double atMs{0};
  /** How long the frame took, in milliseconds. */
  double durationMs{0};
  /** UI-thread time in each phase during the frame (`LoomPhase` order); the rest is the app's and UIKit's. */
  double phaseMs[static_cast<int>(LoomPhase::Count)]{};
};

class LoomFrameMonitor {
 public:
  static LoomFrameMonitor& shared();

  static bool active() noexcept {
    return active_.load(std::memory_order_relaxed);
  }

  /** Starts (or, with `budgetMs <= 0`, stops) recording frames longer than `budgetMs`. UI thread or any thread. */
  void configure(double budgetMs);
  /**
   * A second consumer next to `configure`: `listener(frame)` on the UI thread for every frame longer than `budget()`
   * milliseconds (a budget of 0 or less skips the frame). Set once; null removes it. The jank reporter uses it.
   */
  using LongFrameListener = std::function<void(const LoomLongFrame&)>;
  void setLongFrameListener(std::function<double()> budget, LongFrameListener listener);
  /** The platform's display link, on the UI thread: `timestampSeconds` is the frame's presentation clock. */
  void onFrame(double timestampSeconds);
  /** The app came back to the foreground: the next frame starts a new interval instead of spanning the time away. */
  void resetFrameClock();
  /** The long frames since the last call (at most `kCapacity`; older ones are dropped and counted). */
  std::vector<LoomLongFrame> take(uint32_t& dropped);

  /** Adds UI-thread time to `phase` for the current frame (called by `LoomFramePhase`). */
  void add(LoomPhase phase, double ms) noexcept;

  static constexpr size_t kCapacity = 64;


 private:
  static std::atomic<bool> active_;
  void updateSubscription();
  std::mutex mutex_;
  std::function<double()> listenerBudget_;
  LongFrameListener listener_;
  uint64_t subscription_{0};
  double budgetMs_{0};
  double lastFrame_{0};
  double startedAt_{0};
  double current_[static_cast<int>(LoomPhase::Count)]{};
  std::vector<LoomLongFrame> frames_;
  uint32_t dropped_{0};
};

/**
 * Attributes the UI-thread time of its scope to `phase`. Scopes nest exclusively: an inner phase pauses the outer
 * one (a commit inside a JavaScript task counts as commit). Only the UI thread records.
 */
class LoomFramePhase {
 public:
  explicit LoomFramePhase(LoomPhase phase) noexcept;
  ~LoomFramePhase();
  LoomFramePhase(const LoomFramePhase&) = delete;
  LoomFramePhase& operator=(const LoomFramePhase&) = delete;

  /** Called once by the platform from the UI thread, before any scope can record. */
  static void markUIThread() noexcept;

 private:
  bool recording_{false};
  LoomPhase phase_{LoomPhase::JavaScript};
  LoomFramePhase* outer_{nullptr};
  std::chrono::steady_clock::time_point start_{};
};

/**
 * Launch timings: the time of each launch mark (`LoomMarks`), in milliseconds since the process started. Recorded for
 * the first occurrence of each name only.
 */
class LoomLaunchTimings {
 public:
  static void record(const char* name);
  /** `[name, ms]` pairs in the order they happened. */
  static std::vector<std::pair<std::string, double>> all();
  /** Milliseconds from process start to now (-1 when the platform cannot tell). */
  static double sinceProcessStartMs();
};

} // namespace facebook::react
