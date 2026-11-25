/* Copyright (c) Meta Platforms, Inc. and affiliates. */
#pragma once

#include <mutex>
#include <string>
#include <unordered_map>
#include <vector>

#include <folly/dynamic.h>
#include <react/renderer/core/EventDispatcher.h>
#include <react/renderer/core/EventEmitter.h>
#include <react/renderer/core/RawEvent.h>
#include <react/renderer/core/ReactPrimitives.h>

namespace facebook::react {

/** Direct-renderer event target and pointer-capture registry. */
class LoomEventManager final {
 public:
  explicit LoomEventManager(EventDispatcher::Shared eventDispatcher);
  ~LoomEventManager();
  void registerTarget(SurfaceId, Tag, InstanceHandle::Shared);
  void unregisterTarget(SurfaceId, Tag);
  static void clearSurface(SurfaceId);
  static void setPointerCapture(SurfaceId, Tag, int32_t pointerId);
  static void releasePointerCapture(SurfaceId, Tag, int32_t pointerId);
  static bool hasPointerCapture(SurfaceId, Tag, int32_t pointerId);
  /**
   * iOS: a replayed view is created with an emitter before JS has adopted it. `trackReplayEmitter`
   * marks that emitter's target; an event it emits is parked here (as `deferReplayed` does) and
   * replayed to the real target once `registerTarget` runs, exactly as Android's native events are.
   * The listener this installs on the dispatcher is removed in the destructor.
   */
  void trackReplayEmitter(SurfaceId, Tag, const EventTarget*);
  /** Handles `event` when it came from a tracked replay emitter; true when it was parked or forwarded. */
  bool interceptReplayEmitted(const RawEvent& event);

  void dispatch(
      SurfaceId,
      Tag,
      const std::string&,
      folly::dynamic,
      RawEvent::Category = RawEvent::Category::Unspecified,
      bool unique = false,
      HighResTimeStamp eventTimestamp = HighResTimeStamp::now(),
      bool synchronous = false);

  /**
   * An event aimed at a replayed node before JS adopted it (the safe-area insets event fires as
   * soon as the replayed view attaches, seconds before JS). Kept per tag until `registerTarget`
   * replays it; only non-pointer events, latest per type, at most 8 types per tag.
   */
  struct DeferredEvent {
    std::string type;
    folly::dynamic payload;
    /** Set instead of `payload` for an event a view's own emitter produced (its payload needs a runtime). */
    SharedEventPayload sharedPayload;
    RawEvent::Category category{RawEvent::Category::Unspecified};
    bool unique{false};
    HighResTimeStamp timestamp{HighResTimeStamp::now()};
    bool synchronous{false};
  };
  /** Test/diagnostic: how many events are waiting for (surface, tag). */
  static size_t deferredEventCount(SurfaceId, Tag);

 private:
  static uint64_t key(SurfaceId, Tag);
  void enqueue(
      const SharedEventTarget&,
      const std::string&,
      SharedEventPayload,
      RawEvent::Category,
      bool unique,
      HighResTimeStamp);
  void park(uint64_t targetKey, DeferredEvent);
  EventDispatcher::Shared eventDispatcher_;
  std::shared_ptr<const EventListener> replayListener_;
  std::mutex replayMutex_;
  std::unordered_map<const EventTarget*, uint64_t> replayByTarget_;
  std::unordered_map<uint64_t, const EventTarget*> replayByKey_;
  std::mutex targetsMutex_;
  std::unordered_map<uint64_t, SharedEventTarget> targets_;
  static std::unordered_map<uint64_t, uint64_t> pointerCaptureTargets_;
  static std::mutex pointerCaptureMutex_;
  static std::unordered_map<uint64_t, std::vector<DeferredEvent>> deferred_;
  static std::mutex deferredMutex_;
};

} // namespace facebook::react
