/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#include "LoomMarks.h"

#if LOOM_RENDERER

#include <atomic>

#include <glog/logging.h>

namespace facebook::react {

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
  LOG(INFO) << "LOOM_MARK " << name;
}

} // namespace facebook::react

#endif // LOOM_RENDERER
