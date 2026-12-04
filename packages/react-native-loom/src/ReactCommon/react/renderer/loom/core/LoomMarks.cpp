/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#include "LoomMarks.h"

#if LOOM_RENDERER

#include <atomic>
#include <cstdio>
#include <string>

#include <react/renderer/runtimescheduler/LoomFrameMonitor.h>
#include <react/renderer/runtimescheduler/LoomSettings.h>

#if defined(__ANDROID__)
#include <android/log.h>
#elif defined(__APPLE__)
#include <os/log.h>
#endif

namespace facebook::react {

namespace {

/**
 * The mark line, through the platform's own logger: these fire at surface start, before glog is
 * initialised, and a release app does not forward stderr. The bench's probe sink (when a host
 * installs one) replaces this entirely.
 */
void logMark(const char* name) {
#if defined(__ANDROID__)
  __android_log_print(ANDROID_LOG_WARN, "Loom", "LOOM_MARK %s", name);
#elif defined(__APPLE__)
  os_log_with_type(OS_LOG_DEFAULT, OS_LOG_TYPE_DEFAULT, "LOOM_MARK %{public}s", name);
#else
  std::fprintf(stderr, "LOOM_MARK %s\n", name);
  std::fflush(stderr);
#endif
}

} // namespace

namespace {
std::atomic<LoomMarks::Sink> markSink{nullptr};
} // namespace

void LoomMarks::setSink(Sink sink) {
  markSink.store(sink, std::memory_order_relaxed);
}

bool LoomMarks::traceEnabled() {
  return LoomSettings::get(LoomSettingId::Snapshot) != 0 &&
      LoomSettings::get(LoomSettingId::SnapshotTrace) != 0;
}

void LoomMarks::trace(const std::string& event, const std::string& detail) {
  if (!traceEnabled()) {
    return;
  }
#if defined(__ANDROID__)
  __android_log_print(ANDROID_LOG_WARN, "Loom", "LOOM_TRACE %s %s", event.c_str(), detail.c_str());
#elif defined(__APPLE__)
  os_log_with_type(OS_LOG_DEFAULT, OS_LOG_TYPE_DEFAULT, "LOOM_TRACE %{public}s %{public}s",
                   event.c_str(), detail.c_str());
#else
  std::fprintf(stderr, "LOOM_TRACE %s %s\n", event.c_str(), detail.c_str());
  std::fflush(stderr);
#endif
}

void LoomMarks::mark(const char* name) {
  LoomLaunchTimings::record(name);
  const auto sink = markSink.load(std::memory_order_relaxed);
  if (sink != nullptr) {
    sink(name);
    return;
  }
  // No sink (a plain app): log only when snapshot tracing is on, so a shipped build stays silent.
  if (!traceEnabled()) {
    return;
  }
  logMark(name);
}


} // namespace facebook::react

#endif // LOOM_RENDERER
