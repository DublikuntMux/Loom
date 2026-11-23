/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#include "LoomMarks.h"

#if LOOM_RENDERER

#include <atomic>
#include <cstdio>
#include <string>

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

void LoomMarks::trace(const std::string& event, const std::string& detail) {
  if (LoomSettings::get(LoomSettingId::Snapshot) == 0 ||
      LoomSettings::get(LoomSettingId::SnapshotTrace) == 0) {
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

void LoomMarks::buildMarker() {
#ifndef LOOM_BUILD_SHA
#define LOOM_BUILD_SHA "unknown"
#endif
#if defined(__ANDROID__)
  __android_log_print(
      ANDROID_LOG_WARN, "Loom", "LOOM_TRACE build %s %s %s", LOOM_BUILD_SHA, __DATE__, __TIME__);
#elif defined(__APPLE__)
  os_log_with_type(
      OS_LOG_DEFAULT,
      OS_LOG_TYPE_DEFAULT,
      "LOOM_TRACE build %{public}s %{public}s %{public}s",
      LOOM_BUILD_SHA,
      __DATE__,
      __TIME__);
#else
  std::fprintf(stderr, "LOOM_TRACE build %s %s %s\n", LOOM_BUILD_SHA, __DATE__, __TIME__);
  std::fflush(stderr);
#endif
}

void LoomMarks::mark(const char* name) {
  const auto sink = markSink.load(std::memory_order_relaxed);
  if (sink != nullptr) {
    sink(name);
    return;
  }
  // The host installed no sink (a plain app, or the bench before its probe is ready): one line, so
  // the marks still sit next to `js_ready` in a device log.
  logMark(name);
}

namespace loomdiag {
namespace {
std::atomic<uint64_t> textNanos{0};
std::atomic<unsigned> textCalls{0};
} // namespace
void resetTextMeasure() {
  textNanos.store(0, std::memory_order_relaxed);
  textCalls.store(0, std::memory_order_relaxed);
}
void addTextMeasure(uint64_t nanos, bool call) {
  textNanos.fetch_add(nanos, std::memory_order_relaxed);
  if (call) {
    textCalls.fetch_add(1, std::memory_order_relaxed);
  }
}
uint64_t textMeasureNanos() {
  return textNanos.load(std::memory_order_relaxed);
}
unsigned textMeasureCalls() {
  return textCalls.load(std::memory_order_relaxed);
}
} // namespace loomdiag

} // namespace facebook::react

#endif // LOOM_RENDERER
