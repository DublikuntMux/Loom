/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#include "LoomInput.h"

namespace facebook::react {

LoomInput& LoomInput::shared() {
  static auto* input = new LoomInput();
  return *input;
}

void LoomInput::install(LoomSources& sources) {
  for (const auto kind : {LoomSources::Pan, LoomSources::Gesture, LoomSources::Pointer}) {
    LoomSources::KindHooks hooks;
    hooks.attach = [kind](Tag tag, uint32_t sourceId) { LoomInput::shared().track(kind, tag, sourceId); };
    hooks.detach = [kind](Tag tag, uint32_t sourceId) { LoomInput::shared().untrack(kind, tag, sourceId); };
    sources.addKindHooks(kind, std::move(hooks));
  }
}

void LoomInput::track(uint32_t kind, Tag tag, uint32_t sourceId) {
  std::lock_guard lock(mutex_);
  producers_[kind - LoomSources::Pan][tag] = sourceId;
}

void LoomInput::untrack(uint32_t kind, Tag tag, uint32_t sourceId) {
  std::lock_guard lock(mutex_);
  producers_[kind - LoomSources::Pan].erase(tag);
  if (kind != LoomSources::Pointer) {
    slots_.erase(sourceId);
  }
}

uint32_t LoomInput::idOf(uint32_t kind, Tag tag) const {
  const auto& list = producers_[kind - LoomSources::Pan];
  const auto found = list.find(tag);
  return found == list.end() ? 0 : found->second;
}

void LoomInput::setRelease(uint32_t sourceId, Release release) {
  std::lock_guard lock(mutex_);
  auto& slot = slots_[sourceId];
  slot.released = true;
  slot.release = std::move(release);
}

void LoomInput::panned(Tag tag, double x, double y, bool active, double vx, double vy, int fingers) {
  if (!LoomSources::used()) {
    return;
  }
  auto& sources = LoomSources::shared();
  double outX = x;
  double outY = y;
  bool springs = false;
  Release release;
  uint32_t id = 0;
  {
    std::lock_guard lock(mutex_);
    id = idOf(LoomSources::Pan, tag);
    if (id == 0) {
      return;
    }
    if (const auto found = slots_.find(id); found != slots_.end() && found->second.released) {
      auto& pan = found->second;
      if (active) {
        if (!pan.dragging) {
          // A finger lands: the drag continues from where the view is (a running spring stops there).
          pan.dragging = true;
          sources.read2(id, 0, 1, pan.grabX, pan.grabY);
        }
        outX = pan.grabX + x;
        outY = pan.grabY + y;
      } else {
        pan.dragging = false;
        // Released: the values stay, or spring from where the finger left at its speed.
        sources.read2(id, 0, 1, outX, outY);
        springs = !pan.release.stay;
        if (springs) {
          release = pan.release;
        }
      }
    }
  }
  sources.publishBatch(
      id,
      {{0, outX},
       {1, outY},
       {2, active ? 1.0 : 0.0},
       {3, active ? vx : 0.0},
       {4, active ? vy : 0.0},
       {5, active ? double(fingers) : 0.0}},
      true,
      false);
  if (springs) {
    LoomSources::Settle settle;
    settle.stiffness = release.stiffness;
    settle.damping = release.damping;
    settle.mass = release.mass;
    settle.velocity = vx;
    settle.snap = release.snapX;
    sources.settle(id, 0, settle);
    settle.velocity = vy;
    settle.snap = release.snapY;
    sources.settle(id, 1, settle);
  }
}

void LoomInput::gestured(Tag tag, double scale, double rotation, double focalX, double focalY, bool pressed, int fingers) {
  if (!LoomSources::used()) {
    return;
  }
  auto& sources = LoomSources::shared();
  uint32_t id = 0;
  {
    std::lock_guard lock(mutex_);
    id = idOf(LoomSources::Gesture, tag);
    if (id == 0) {
      return;
    }
    if (const auto found = slots_.find(id); found != slots_.end() && found->second.released && found->second.release.stay) {
      // Stays: each pinch continues from where the last one ended.
      auto& hold = found->second;
      if (fingers >= 2) {
        hold.pinching = true;
        hold.lastScale = hold.scale * scale;
        hold.lastRotation = hold.rotation + rotation;
      } else if (hold.pinching) {
        hold.pinching = false;
        hold.scale = hold.lastScale;
        hold.rotation = hold.lastRotation;
      }
      scale = hold.pinching ? hold.lastScale : hold.scale;
      rotation = hold.pinching ? hold.lastRotation : hold.rotation;
    }
  }
  sources.publishBatch(
      id,
      {{0, scale - 1},
       {1, rotation},
       {2, focalX},
       {3, focalY},
       {4, pressed ? 1.0 : 0.0},
       {5, pressed ? double(fingers) : 0.0}},
      true,
      false);
}

void LoomInput::pointed(Tag tag, double x, double y, bool inside) {
  if (!LoomSources::used()) {
    return;
  }
  uint32_t id = 0;
  {
    std::lock_guard lock(mutex_);
    id = idOf(LoomSources::Pointer, tag);
  }
  if (id == 0) {
    return;
  }
  auto& sources = LoomSources::shared();
  // Leaving keeps the last position: a hover effect fades out where the pointer left.
  if (inside) {
    sources.publishBatch(id, {{0, x}, {1, y}, {2, 1.0}}, true, false);
  } else {
    sources.publishBatch(id, {{2, 0.0}}, true, false);
  }
}

} // namespace facebook::react
