/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#include "LoomInput.h"

namespace facebook::react {

LoomInput& LoomInput::shared() {
  static auto* input = new LoomInput();
  return *input;
}

void LoomInput::install(LoomSources& sources) {
  for (const auto kind : {LoomSources::Pan, LoomSources::Gesture}) {
    LoomSources::KindHooks hooks;
    hooks.detach = [](Tag, uint32_t sourceId) { LoomInput::shared().forget(sourceId); };
    sources.addKindHooks(kind, std::move(hooks));
  }
}

void LoomInput::forget(uint32_t sourceId) {
  std::lock_guard lock(mutex_);
  releases_.erase(sourceId);
  pans_.erase(sourceId);
  holds_.erase(sourceId);
}

void LoomInput::setRelease(uint32_t sourceId, Release release) {
  std::lock_guard lock(mutex_);
  releases_[sourceId] = std::move(release);
}

void LoomInput::panned(Tag tag, double x, double y, bool active, double vx, double vy, int fingers) {
  if (!LoomSources::used()) {
    return;
  }
  auto& sources = LoomSources::shared();
  const auto id = sources.sourceOf(tag, LoomSources::Pan);
  if (id == 0) {
    return;
  }
  double outX = x;
  double outY = y;
  bool springs = false;
  Release release;
  {
    std::lock_guard lock(mutex_);
    if (const auto found = releases_.find(id); found != releases_.end()) {
      auto& pan = pans_[id];
      release = found->second;
      if (active) {
        if (!pan.dragging) {
          // A finger lands: the drag continues from where the view is (a running spring stops there).
          pan.dragging = true;
          pan.grabX = sources.read(id, 0);
          pan.grabY = sources.read(id, 1);
        }
        outX = pan.grabX + x;
        outY = pan.grabY + y;
      } else {
        pan.dragging = false;
        // Released: the values stay, or spring from where the finger left at its speed.
        outX = sources.read(id, 0);
        outY = sources.read(id, 1);
        springs = !release.stay;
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
  const auto id = sources.sourceOf(tag, LoomSources::Gesture);
  if (id == 0) {
    return;
  }
  {
    std::lock_guard lock(mutex_);
    if (const auto found = releases_.find(id); found != releases_.end() && found->second.stay) {
      // Stays: each pinch continues from where the last one ended.
      auto& hold = holds_[id];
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
  auto& sources = LoomSources::shared();
  const auto id = sources.sourceOf(tag, LoomSources::Pointer);
  if (id == 0) {
    return;
  }
  // Leaving keeps the last position: a hover effect fades out where the pointer left.
  if (inside) {
    sources.publishBatch(id, {{0, x}, {1, y}, {2, 1.0}}, true, false);
  } else {
    sources.publishBatch(id, {{2, 0.0}}, true, false);
  }
}

} // namespace facebook::react
