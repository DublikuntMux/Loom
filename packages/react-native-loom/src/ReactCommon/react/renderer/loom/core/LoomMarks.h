/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#pragma once

// Only the Loom renderer build (LOOM_RENDERER) compiles this header; without it Fabric is untouched.
#if LOOM_RENDERER

#include <string>

namespace facebook::react {

/**
 * Named points in a launch, for the benchmark harness: `js_ready`, `snapshot_replay_begin` and
 * friends. A host app installs a sink to fold them into its own probe log (the bench app does that
 * from its native probe); with no sink they are one log line each, so they still show up next to the
 * other marks in a device log.
 *
 * A mark is a name, not a measurement: the sink stamps its own time.
 */
class LoomMarks {
 public:
  using Sink = void (*)(const char* name);

  /** Installs (or, with nullptr, clears) the host's sink. Called once at startup. */
  static void setSink(Sink sink);
  /** Records `name`. Cheap: one pointer read and, at worst, one log line. */
  static void mark(const char* name);
  /**
   * A snapshot diagnostic line (`event detail`), only with `snapshot` and `snapshotTrace` on, so a
   * release build with snapshots enabled stays quiet. Platform logger, same as `mark`.
   */
  static void trace(const std::string& event, const std::string& detail);

  /**
   * One startup line naming the build that produced this binary: `LOOM_TRACE build <sha> <date>
   * <time>`. Unconditional (not gated by a setting), so a run can prove which build it is before
   * any behaviour is read. The sha comes from `LOOM_BUILD_SHA`, set by the build script.
   */
  static void buildMarker();

  /** First-screen snapshots (see the snapshot blueprint). */
  static constexpr const char* kReplayBegin = "snapshot_replay_begin";
  static constexpr const char* kReplayEnd = "snapshot_replay_end";
  static constexpr const char* kFirstFrame = "snapshot_first_frame";
  static constexpr const char* kHydrateEnd = "snapshot_hydrate_end";
  /** How long the store's load took: the file read and the JSON parse, separately. */
  static constexpr const char* kLoadDone = "snapshot_load_ms";
  static constexpr const char* kReadDone = "snapshot_read_ms";
  static constexpr const char* kParseDone = "snapshot_parse_ms";
};

/**
 * Platform text measurement accounting used by the layout path: total time and call count for the
 * platform measure calls of one layout pass (cheap atomics, no allocation).
 */
namespace loomdiag {
void resetTextMeasure();
void addTextMeasure(uint64_t nanos, bool call);
uint64_t textMeasureNanos();
unsigned textMeasureCalls();
} // namespace loomdiag

} // namespace facebook::react

#endif // LOOM_RENDERER
