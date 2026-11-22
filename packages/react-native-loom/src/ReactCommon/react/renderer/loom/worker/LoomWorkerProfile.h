/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 * Licensed under the MIT license in the LICENSE file in the root directory.
 */
#pragma once

#include <atomic>
#include <map>
#include <mutex>
#include <string>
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
    // Cumulative, never reset: read by loomProfileClock for per-commit deltas.
    std::atomic<uint64_t> boundaryCumUs{0};
    std::atomic<uint64_t> commitCallCumUs{0};
    std::atomic<uint64_t> inlineCumUs{0};
    std::atomic<uint64_t> completeRootCumUs{0};
    std::atomic<uint64_t> readCumUs{0};
    std::atomic<uint64_t> submitCumUs{0};
    std::atomic<uint64_t> commitCalls{0}; // cumulative loomCommit entries
    std::atomic<uint64_t> boundaryCumCount{0};
    std::atomic<uint64_t> opsCum{0};     // loomCommit ops
    std::atomic<uint64_t> jsiOpsCum{0};  // JSI value operations (see LOOM_JSI_OP)
    // The read's parts (JS thread), reset with the totals.
    std::atomic<uint64_t> readHandleUs{0};
    std::atomic<uint64_t> readSideUs{0};
    std::atomic<uint64_t> readCompatUs{0};
    std::atomic<uint64_t> readHandleCount{0};
    std::atomic<uint64_t> readJsiUs{0};    // side fetches and string reads in the reader
    std::atomic<uint64_t> readJsiCount{0};
    std::atomic<uint64_t> textUs{0};
    std::atomic<uint64_t> textCalls{0};
    std::atomic<uint64_t> textCacheHits{0};
    static void addMax(std::atomic<uint64_t>& max, uint64_t value) {
      auto seen = max.load(std::memory_order_relaxed);
      while (value > seen && !max.compare_exchange_weak(seen, value, std::memory_order_relaxed)) {
      }
    }
  };
  /** JSI value operations our code does on the JS thread (profiling builds), and host-function entries by name. */
  struct JsiOps {
    std::atomic<uint64_t> getProperty{0}, getPropertyNames{0}, getValueAtIndex{0}, utf8{0}, setProperty{0}, createString{0};
    std::atomic<uint64_t> total() const {
      return getProperty + getPropertyNames + getValueAtIndex + utf8 + setProperty + createString;
    }
  };
  static JsiOps& jsiOps();
  /** Host-function entries from JS, by method name. */
  static void countEntry(const std::string& method);
  static std::map<std::string, uint64_t> takeEntries();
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

inline std::mutex gLoomWorkerProfileEntriesMutex;
inline std::map<std::string, uint64_t> gLoomWorkerProfileEntries;

inline void LoomWorkerProfile::countEntry(const std::string& method) {
  std::lock_guard lock(gLoomWorkerProfileEntriesMutex);
  ++gLoomWorkerProfileEntries[method];
}

inline std::map<std::string, uint64_t> LoomWorkerProfile::takeEntries() {
  std::lock_guard lock(gLoomWorkerProfileEntriesMutex);
  std::map<std::string, uint64_t> taken;
  taken.swap(gLoomWorkerProfileEntries);
  return taken;
}

inline LoomWorkerProfile::JsiOps gLoomWorkerProfileJsiOps{};

inline LoomWorkerProfile::JsiOps& LoomWorkerProfile::jsiOps() {
  return gLoomWorkerProfileJsiOps;
}

inline LoomWorkerProfile::Passes& LoomWorkerProfile::passes() {
  return gLoomWorkerProfilePasses;
}

inline LoomWorkerProfile::Metrics& LoomWorkerProfile::metrics() {
  return gLoomWorkerProfileMetrics;
}
} // namespace facebook::react

namespace facebook::react {
/** Adds the time of its scope to a read counter when profiling; otherwise costs one branch. */
struct LoomReadTimer {
  std::atomic<uint64_t>* into;
  LoomWorkerProfile::Clock::time_point start;
  explicit LoomReadTimer(std::atomic<uint64_t>& counter)
      : into(LoomWorkerProfile::enabled() ? &counter : nullptr),
        start(into != nullptr ? LoomWorkerProfile::Clock::now() : LoomWorkerProfile::Clock::time_point{}) {}
  ~LoomReadTimer() {
    if (into != nullptr) {
      // Nanoseconds: the timed calls are often under a microsecond.
      into->fetch_add(
          static_cast<uint64_t>(std::chrono::duration<double, std::nano>(LoomWorkerProfile::Clock::now() - start).count()),
          std::memory_order_relaxed);
    }
  }
};

} // namespace facebook::react

// Counts a JSI value operation on the JS thread; compiled out with the profile.
#if LOOM_PROFILE_WORKER
#define LOOM_JSI_OP(field, n) \
  (::facebook::react::LoomWorkerProfile::passes().jsiOpsCum.fetch_add((n), std::memory_order_relaxed), \
   ::facebook::react::LoomWorkerProfile::jsiOps().field.fetch_add((n), std::memory_order_relaxed))
#else
#define LOOM_JSI_OP(field, n) \
  do {                        \
  } while (false)
#endif
