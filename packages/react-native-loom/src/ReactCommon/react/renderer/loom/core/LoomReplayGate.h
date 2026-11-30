/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#pragma once

// Only the Loom renderer build (LOOM_RENDERER) compiles this header; without it Fabric is untouched.
#if LOOM_RENDERER

#include <atomic>
#include <string>

#include <react/renderer/core/ReactPrimitives.h>

namespace facebook::react {

/**
 * The decisions around one surface's snapshot replay, kept free of the binding so they can be tested:
 * which surface may replay at all, whether a snapshot belongs to the surface's app, and the phase a
 * replay moves through. The caller serialises access (the binding holds its snapshot mutex).
 *
 * A replayed tree that React will not hydrate must not stay on screen (JS would render a full tree
 * beside it), so `finish` and `timeout` decide when the tree is cleared.
 */
class LoomReplayGate {
 public:
  enum class Phase : uint8_t { None, InFlight, Done, Failed, Cancelled };
  enum class Finish : uint8_t { Done, Failed, ClearTree };

  /**
   * The first surface to start in this process claims the replay; asking again with the same surface
   * id passes (iOS starts a surface twice), any other surface is refused. Activity recreation, warm
   * starts and a second surface therefore never replay.
   */
  static bool claimFirstSurface(std::atomic<SurfaceId>& claim, SurfaceId surfaceId);
  static std::atomic<SurfaceId>& processClaim();

  /** A snapshot belongs to the app (surface module name) that captured it. */
  static bool appKeyMatches(const std::string& snapshotAppKey, const std::string& surfaceAppKey);

  Phase phase() const {
    return phase_;
  }
  /** None -> InFlight; false when a replay already started for this surface. */
  bool begin();
  /** The replay never ran (no snapshot, no renderer): a plain launch. */
  void skip();
  /** The replay threw; its half-built tree was already dropped. A cancelled gate stays cancelled. */
  void fail();
  /** JS gave up waiting: the job must clear its tree when it ends. Only an in-flight replay. */
  void timeout();
  /**
   * The job ended without throwing. `hydrated`: the mirror is complete and handed to JS. Anything
   * else (an incomplete mirror, or JS already stopped waiting) means the replayed tree has to go.
   */
  Finish finish(bool hydrated);
  /** What JS's query answers when the job is no longer in flight. */
  bool replayed() const {
    return phase_ == Phase::Done;
  }

 private:
  Phase phase_{Phase::None};
};

} // namespace facebook::react

#endif // LOOM_RENDERER
