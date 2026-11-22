/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 * Licensed under the MIT license in the LICENSE file in the root directory.
 */
#pragma once

#include <atomic>
#include <chrono>
#include <cstdint>

#include <react/renderer/runtimescheduler/LoomSettings.h>
#include <react/renderer/loom/host/LoomPlatformTraits.h>

// Compiled out unless the build profiles Loom: Android `loom.profile` (LOOM_PROFILE), iOS
// `loom.releaseProfiling` (the Loom pods define LOOM_PROFILE_WORKER). Then `Loom.profileWorker`
// (see LoomSettings.h) switches it at runtime.
#ifndef LOOM_PROFILE_WORKER
#if defined(LOOM_PROFILE) && LOOM_PROFILE
#define LOOM_PROFILE_WORKER 1
#else
#define LOOM_PROFILE_WORKER 0
#endif
#endif

namespace facebook::react {
struct LoomWorkerProfile {
  using Clock = std::chrono::steady_clock;
  struct Metrics {
    double prepare{0}, layout{0}, diff{0}, effects{0}, text{0};
    unsigned textCalls{0};
  };
  static bool enabled() {
#if LOOM_PROFILE_WORKER
    return LoomSettings::enabled(LoomSettingId::ProfileWorker);
#else
    return false;
#endif
  }
  static double ms(Clock::time_point start, Clock::time_point end) {
    return std::chrono::duration<double, std::milli>(end - start).count();
  }
  static int64_t ticks(Clock::time_point time) {
    return std::chrono::duration_cast<std::chrono::microseconds>(
               time.time_since_epoch())
        .count();
  }
  /** Commit passes (`completeRoot`) run since the last read of the totals, on any thread. Microseconds. */
  struct Passes {
    std::atomic<uint64_t> count{0};
    std::atomic<uint64_t> totalUs{0};
    std::atomic<uint64_t> maxUs{0};
    std::atomic<uint64_t> prepareUs{0};
    std::atomic<uint64_t> layoutUs{0};
    std::atomic<uint64_t> diffUs{0};
    std::atomic<uint64_t> flushUs{0};
    // The worker's jobs: the UI-thread apply, the compute, and the wait between them.
    std::atomic<uint64_t> uiUs{0};
    std::atomic<uint64_t> uiMaxUs{0};
    std::atomic<uint64_t> computeUs{0};
    std::atomic<uint64_t> deliveryUs{0};
    std::atomic<uint64_t> deliveryMaxUs{0};
    std::atomic<uint64_t> jobs{0};
    std::atomic<uint64_t> inlineUs{0}; // jobs computed on the calling (JS) thread: runIfIdle / tryRunInline
    std::atomic<uint64_t> inlineCount{0};
    std::atomic<uint64_t> boundaryUs{0}; // the Fabric arm's JSI calls (createNode, cloneNode*, appendChild*, completeRoot)
    std::atomic<uint64_t> boundaryCount{0};
    std::atomic<uint64_t> textUs{0};
    std::atomic<uint64_t> textCalls{0};
    std::atomic<uint64_t> textCacheHits{0};
    static void addMax(std::atomic<uint64_t>& max, uint64_t value) {
      auto seen = max.load(std::memory_order_relaxed);
      while (value > seen && !max.compare_exchange_weak(seen, value, std::memory_order_relaxed)) {
      }
    }
  };
  static Passes& passes();
  static Metrics& metrics();
  struct TextScope {
    Clock::time_point start{};
    TextScope() {
      if (enabled())
        start = Clock::now();
    }
    ~TextScope() {
      if (enabled()) {
        metrics().text += ms(start, Clock::now());
        ++metrics().textCalls;
      }
    }
  };
};

// Per thread. A namespace-scope inline variable, not a function-local static: see
// LoomPlatformTraits.h (per-module copies under hidden inlines and prelinking).
inline thread_local LoomWorkerProfile::Metrics gLoomWorkerProfileMetrics{};

inline LoomWorkerProfile::Passes gLoomWorkerProfilePasses{};

inline LoomWorkerProfile::Passes& LoomWorkerProfile::passes() {
  return gLoomWorkerProfilePasses;
}

inline LoomWorkerProfile::Metrics& LoomWorkerProfile::metrics() {
  return gLoomWorkerProfileMetrics;
}
} // namespace facebook::react
