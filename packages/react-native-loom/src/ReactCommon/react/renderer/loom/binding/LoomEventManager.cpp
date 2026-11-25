/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#include "LoomEventManager.h"

#include <algorithm>

#include "../core/LoomMarks.h"
#include "../core/LoomRenderer.h"

#include <react/renderer/core/DynamicEventPayload.h>
#include <react/renderer/loom/host/LoomPlatformTraits.h>
#include "../worker/LoomWorkerProfile.h"

#include <mutex>
#include <unordered_set>
#include <utility>
namespace facebook::react {

LoomEventManager::LoomEventManager(
    EventDispatcher::Shared eventDispatcher)
    : eventDispatcher_(std::move(eventDispatcher)) {}

LoomEventManager::~LoomEventManager() {
  if (listenerInstalled_ && eventDispatcher_ != nullptr) {
    // Waits for a listener call in flight (the dispatcher holds its lock while calling).
    eventDispatcher_->removeListener(replayListener_);
  }
  std::unordered_set<uint64_t> ownedTargets;
  {
    std::lock_guard lock(targetsMutex_);
    ownedTargets.reserve(targets_.size());
    for (const auto& entry : targets_) {
      ownedTargets.insert(entry.first);
    }
    targets_.clear();
  }
  std::lock_guard lock(pointerCaptureMutex_);
  for (auto iterator = pointerCaptureTargets_.begin();
       iterator != pointerCaptureTargets_.end();) {
    if (ownedTargets.count(iterator->second) != 0) {
      iterator = pointerCaptureTargets_.erase(iterator);
    } else {
      ++iterator;
    }
  }
}

std::unordered_map<uint64_t, uint64_t>
    LoomEventManager::pointerCaptureTargets_;
std::mutex LoomEventManager::pointerCaptureMutex_;
std::unordered_map<uint64_t, std::vector<LoomEventManager::DeferredEvent>>
    LoomEventManager::deferred_;
std::mutex LoomEventManager::deferredMutex_;

uint64_t LoomEventManager::key(SurfaceId surfaceId, Tag tag) {
  return (static_cast<uint64_t>(static_cast<uint32_t>(surfaceId)) << 32) |
      static_cast<uint32_t>(tag);
}

void LoomEventManager::registerTarget(
    SurfaceId surfaceId,
    Tag tag,
    InstanceHandle::Shared instanceHandle) {
  if (instanceHandle == nullptr) {
    return;
  }
  auto target = std::make_shared<EventTarget>(instanceHandle, surfaceId);
  target->setEnabled(true);
  const auto targetKey = key(surfaceId, tag);
  {
    std::lock_guard lock(targetsMutex_);
    targets_[targetKey] = target;
  }
  // The view's temporary emitter is replaced right after this call: stop watching it.
  untrack(targetKey);
  // A replayed node may have emitted an event before JS adopted it: replay what was kept once the
  // target exists (outside the targets lock; `dispatch` takes it).
  std::vector<DeferredEvent> pending;
  {
    std::lock_guard lock(deferredMutex_);
    const auto entry = deferred_.find(targetKey);
    if (entry != deferred_.end()) {
      pending = std::move(entry->second);
      deferred_.erase(entry);
    }
  }
  for (auto& event : pending) {
    if (LoomMarks::traceEnabled()) {
      LoomMarks::trace("deferred event replayed", "tag=" + std::to_string(tag) + " type=" + event.type);
    }
    if (event.sharedPayload != nullptr) {
      enqueue(target, event.type, std::move(event.sharedPayload), event.category, event.unique, event.timestamp);
      continue;
    }
    dispatch(
        surfaceId,
        tag,
        event.type,
        std::move(event.payload),
        event.category,
        event.unique,
        event.timestamp,
        event.synchronous);
  }
}

size_t LoomEventManager::deferredEventCount(SurfaceId surfaceId, Tag tag) {
  std::lock_guard lock(deferredMutex_);
  const auto entry = deferred_.find(key(surfaceId, tag));
  return entry == deferred_.end() ? 0 : entry->second.size();
}

namespace {
/** A pointer/touch event is meaningless for a node the user cannot touch yet. */
bool isPointerEvent(const std::string& type) {
  return type.rfind("topTouch", 0) == 0 || type.rfind("topPointer", 0) == 0 ||
      type.rfind("topMouse", 0) == 0;
}

bool isReplayTag(Tag tag) {
  return tag >= LoomRenderer::kReplayTagOffset;
}
} // namespace

void LoomEventManager::trackReplayEmitter(SurfaceId surfaceId, Tag tag, const EventTarget* target) {
  if (target == nullptr) {
    return;
  }
  const auto targetKey = key(surfaceId, tag);
  std::lock_guard listenerLock(listenerMutex_);
  {
    std::lock_guard lock(replayMutex_);
    const auto previous = replayByKey_.find(targetKey);
    if (previous != replayByKey_.end()) {
      replayByTarget_.erase(previous->second);
    }
    replayByKey_[targetKey] = target;
    replayByTarget_[target] = targetKey;
    replayCount_.store(replayByKey_.size(), std::memory_order_release);
  }
  if (!listenerInstalled_ && eventDispatcher_ != nullptr) {
    replayListener_ = std::make_shared<const EventListener>(
        [this](const RawEvent& event) { return interceptReplayEmitted(event); });
    eventDispatcher_->addListener(replayListener_);
    listenerInstalled_ = true;
  }
}

void LoomEventManager::untrack(uint64_t targetKey) {
  untrackWhere([targetKey](uint64_t candidate) { return candidate == targetKey; });
}

void LoomEventManager::untrackSurface(SurfaceId surfaceId) {
  const auto prefix = static_cast<uint64_t>(static_cast<uint32_t>(surfaceId)) << 32;
  untrackWhere([prefix](uint64_t candidate) { return (candidate & 0xffffffff00000000ULL) == prefix; });
}

void LoomEventManager::untrackWhere(const std::function<bool(uint64_t)>& matches) {
  if (replayCount_.load(std::memory_order_acquire) == 0) {
    return; // nothing tracked: no locks on the common path
  }
  std::lock_guard listenerLock(listenerMutex_);
  {
    std::lock_guard lock(replayMutex_);
    for (auto it = replayByKey_.begin(); it != replayByKey_.end();) {
      if (matches(it->first)) {
        replayByTarget_.erase(it->second);
        it = replayByKey_.erase(it);
      } else {
        ++it;
      }
    }
    replayCount_.store(replayByKey_.size(), std::memory_order_release);
  }
  syncListener();
}

void LoomEventManager::syncListener() {
  // Called with listenerMutex_ held and replayMutex_ released.
  if (replayCount_.load(std::memory_order_acquire) == 0 && listenerInstalled_ && eventDispatcher_ != nullptr) {
    eventDispatcher_->removeListener(replayListener_);
    listenerInstalled_ = false;
  }
}

size_t LoomEventManager::trackedReplayEmitterCount() const {
  std::lock_guard lock(replayMutex_);
  return replayByKey_.size();
}

bool LoomEventManager::replayListenerInstalled() const {
  return listenerInstalled_;
}

void LoomEventManager::park(uint64_t targetKey, DeferredEvent deferred) {
  std::lock_guard lock(deferredMutex_);
  auto& list = deferred_[targetKey];
  const auto existing = std::find_if(list.begin(), list.end(), [&deferred](const DeferredEvent& event) {
    return event.type == deferred.type;
  });
  if (existing != list.end()) {
    *existing = std::move(deferred); // latest per type wins
  } else if (list.size() < 8) {
    list.push_back(std::move(deferred));
  }
}

bool LoomEventManager::interceptReplayEmitted(const RawEvent& event) {
  if (replayCount_.load(std::memory_order_acquire) == 0) {
    return false; // every event of an app that is not hydrating: one atomic read
  }
  uint64_t targetKey = 0;
  {
    std::lock_guard lock(replayMutex_);
    const auto tracked = replayByTarget_.find(event.eventTarget.get());
    if (tracked == replayByTarget_.end()) {
      return false;
    }
    targetKey = tracked->second;
  }
  const auto tag = static_cast<Tag>(static_cast<uint32_t>(targetKey));
  {
    // Adopted already (registerTarget untracks right before the view's emitter is replaced, on the
    // same thread, so this is only a race): let the event take its normal path. Re-enqueueing from
    // inside a dispatcher listener would re-enter the dispatcher's own lock.
    std::lock_guard lock(targetsMutex_);
    if (targets_.find(targetKey) != targets_.end()) {
      return false;
    }
  }
  if (!isPointerEvent(event.type)) {
    park(targetKey, DeferredEvent{event.type, folly::dynamic(), event.eventPayload, event.category, event.isUnique, event.eventStartTimeStamp, false});
    if (LoomMarks::traceEnabled()) {
      LoomMarks::trace("deferred event", "tag=" + std::to_string(tag) + " type=" + event.type);
    }
  }
  return true;
}

void LoomEventManager::enqueue(
    const SharedEventTarget& target,
    const std::string& type,
    SharedEventPayload payload,
    RawEvent::Category category,
    bool unique,
    HighResTimeStamp timestamp) {
  if (eventDispatcher_ == nullptr) {
    return;
  }
  RawEvent event(type, std::move(payload), target, std::weak_ptr<const ShadowNodeFamily>{}, category, unique, timestamp);
  if (unique) {
    eventDispatcher_->dispatchUniqueEvent(std::move(event));
  } else {
    eventDispatcher_->dispatchEvent(std::move(event));
  }
}

void LoomEventManager::unregisterTarget(SurfaceId surfaceId, Tag tag) {
  const auto targetKey = key(surfaceId, tag);
  {
    std::lock_guard lock(targetsMutex_);
    targets_.erase(targetKey);
  }
  untrack(targetKey);
  {
    std::lock_guard lock(deferredMutex_);
    deferred_.erase(targetKey);
  }
  std::lock_guard captureLock(pointerCaptureMutex_);
  for (auto iterator = pointerCaptureTargets_.begin();
       iterator != pointerCaptureTargets_.end();) {
    if (iterator->second == targetKey) {
      iterator = pointerCaptureTargets_.erase(iterator);
    } else {
      ++iterator;
    }
  }
}

void LoomEventManager::clearSurface(SurfaceId surfaceId) {
  {
    std::lock_guard lock(deferredMutex_);
    const auto prefix = static_cast<uint64_t>(static_cast<uint32_t>(surfaceId)) << 32;
    for (auto it = deferred_.begin(); it != deferred_.end();) {
      if ((it->first & 0xffffffff00000000ULL) == prefix) {
        it = deferred_.erase(it);
      } else {
        ++it;
      }
    }
  }
  std::lock_guard lock(pointerCaptureMutex_);
  const auto surfacePrefix =
      static_cast<uint64_t>(static_cast<uint32_t>(surfaceId)) << 32;
  for (auto iterator = pointerCaptureTargets_.begin();
       iterator != pointerCaptureTargets_.end();) {
    const auto captureKey = iterator->first;
    const auto targetKey = iterator->second;
    if ((captureKey & 0xffffffff00000000ULL) == surfacePrefix ||
        (targetKey & 0xffffffff00000000ULL) == surfacePrefix) {
      iterator = pointerCaptureTargets_.erase(iterator);
    } else {
      ++iterator;
    }
  }
}

void LoomEventManager::setPointerCapture(
    SurfaceId surfaceId,
    Tag tag,
    int32_t pointerId) {
  std::lock_guard lock(pointerCaptureMutex_);
  pointerCaptureTargets_[key(surfaceId, pointerId)] = key(surfaceId, tag);
}

void LoomEventManager::releasePointerCapture(
    SurfaceId surfaceId,
    Tag tag,
    int32_t pointerId) {
  const auto captureKey = key(surfaceId, pointerId);
  std::lock_guard lock(pointerCaptureMutex_);
  const auto iterator = pointerCaptureTargets_.find(captureKey);
  if (iterator != pointerCaptureTargets_.end() &&
      iterator->second == key(surfaceId, tag)) {
    pointerCaptureTargets_.erase(iterator);
  }
}

bool LoomEventManager::hasPointerCapture(
    SurfaceId surfaceId,
    Tag tag,
    int32_t pointerId) {
  std::lock_guard lock(pointerCaptureMutex_);
  const auto capture = pointerCaptureTargets_.find(key(surfaceId, pointerId));
  return capture != pointerCaptureTargets_.end() &&
      capture->second == key(surfaceId, tag);
}

void LoomEventManager::dispatch(
    SurfaceId surfaceId,
    Tag tag,
    const std::string& type,
    folly::dynamic payload,
    RawEvent::Category category,
    bool unique,
    HighResTimeStamp eventTimestamp,
    bool synchronous) {
  if (payload.isObject()) {
    const auto* pointerId = payload.get_ptr("pointerId");
    if (pointerId != nullptr && pointerId->isNumber()) {
      std::lock_guard lock(pointerCaptureMutex_);
      const auto capture = pointerCaptureTargets_.find(
          key(surfaceId, static_cast<int32_t>(pointerId->asInt())));
      if (capture != pointerCaptureTargets_.end()) {
        tag = static_cast<Tag>(static_cast<uint32_t>(capture->second));
      }
    }
  }
  SharedEventTarget target;
  {
    std::lock_guard lock(targetsMutex_);
    auto iterator = targets_.find(key(surfaceId, tag));
    if (iterator == targets_.end()) {
#if LOOM_PROFILE
      if (LoomWorkerProfile::enabled() &&
          (type == "topTouchStart" || type == "topTouchEnd" ||
           type == "topTouchCancel")) {
        loomLog(
            LoomLogLevel::Profile,
            "LoomDirectEvent",
            "missing-target surface=%d tag=%d type=%s targets=%zu",
            static_cast<int>(surfaceId),
            static_cast<int>(tag),
            type.c_str(),
            targets_.size());
      }
#endif
      if (isReplayTag(tag) && !isPointerEvent(type)) {
        park(
            key(surfaceId, tag),
            DeferredEvent{
                type, std::move(payload), nullptr, category, unique, eventTimestamp, synchronous});
        if (LoomMarks::traceEnabled()) {
          LoomMarks::trace("deferred event", "tag=" + std::to_string(tag) + " type=" + type);
        }
      }
      return;
    }
    target = iterator->second;
  }
  if (eventDispatcher_ == nullptr) {
    return;
  }
#if LOOM_PROFILE
  if (LoomWorkerProfile::enabled() &&
      (type == "topTouchStart" || type == "topTouchEnd" ||
       type == "topTouchCancel")) {
    loomLog(
        LoomLogLevel::Profile,
        "LoomDirectEvent",
        "enqueue surface=%d tag=%d type=%s sync=%d",
        static_cast<int>(surfaceId),
        static_cast<int>(tag),
        type.c_str(),
        synchronous);
  }
#endif
  RawEvent event(
      type,
      DynamicEventPayload::create(std::move(payload)),
      target,
      std::weak_ptr<const ShadowNodeFamily>{},
      category,
      unique,
      eventTimestamp);
  if (unique) {
    eventDispatcher_->dispatchUniqueEvent(std::move(event));
  } else {
    eventDispatcher_->dispatchEvent(std::move(event));
  }
  if (!synchronous) {
    return;
  }
  if (loomJavaScriptOnUIThread()) {
    eventDispatcher_->experimental_flushSync(tag);
    return;
  }
  // A synchronous event blocks the calling (UI) thread until JavaScript has
  // handled it. With JavaScript on its own thread that wait can deadlock against
  // a JS thread that is itself waiting for the UI thread to apply worker
  // results, so the event is delivered asynchronously instead. Waits go from JS
  // to UI only.
  static std::once_flag logged;
  std::call_once(logged, [] {
    loomLog(
        LoomLogLevel::Info,
        "LoomDirectEvent",
        "synchronous events are delivered asynchronously when JavaScript is not on the UI thread");
  });
}

} // namespace facebook::react
