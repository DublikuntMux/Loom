/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#include "LoomMarks.h"

#if LOOM_RENDERER

#include <atomic>
#include <cstdio>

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

} // namespace facebook::react

#endif // LOOM_RENDERER
