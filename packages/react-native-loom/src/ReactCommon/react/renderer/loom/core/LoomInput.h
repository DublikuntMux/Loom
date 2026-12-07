/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#pragma once

#include "LoomSources.h"

#include <mutex>
#include <unordered_map>
#include <vector>

namespace facebook::react {

/**
 * The platform's pan, gesture and pointer reports turned into the channels of the built-in source kinds. It only
 * uses what a library has: a kind's source (`sourceOf`), `publishBatch`, `read` and `settle`.
 *
 * Pan: x, y, active, vx, vy, fingers. Gesture: scale - 1, rotation, focalX, focalY, pressed, fingers. Pointer: x, y, inside.
 */
class LoomInput {
 public:
  static LoomInput& shared();
  /** Cleans a source's state up when its view stops producing it. */
  static void install(LoomSources& sources);

  /** A pan or gesture source's release: a spring to 0 or to the snap point the release velocity points at, or staying. */
  struct Release {
    double stiffness{170};
    double damping{26};
    double mass{1};
    std::vector<double> snapX;
    std::vector<double> snapY;
    /** Values stay where the finger left them, and the next touch continues from there (no spring). */
    bool stay{false};
  };
  void setRelease(uint32_t sourceId, Release release);

  /** The translation of the fingers' centroid, whether a finger is down, and its velocity (points per second). */
  void panned(Tag tag, double x, double y, bool active, double vx = 0, double vy = 0, int fingers = 1);
  /** Pinch scale (1 at rest), rotation in degrees, focal point in the view's coordinates, whether a finger is down and how many. */
  void gestured(Tag tag, double scale, double rotation, double focalX, double focalY, bool pressed, int fingers = 1);
  /** A pointer (mouse, trackpad, stylus) over a view, in its coordinates; `inside` false once it leaves. */
  void pointed(Tag tag, double x, double y, bool inside);

 private:
  /** What is kept for one source: its release, and where a pan or a pinch continues from. */
  struct Slot {
    bool released{false};
    Release release;
    bool dragging{false};
    double grabX{0}, grabY{0};
    double scale{1}, rotation{0}, lastScale{1}, lastRotation{0};
    bool pinching{false};
  };
  void track(uint32_t kind, Tag tag, uint32_t sourceId);
  void untrack(uint32_t kind, Tag tag, uint32_t sourceId);
  /** The source `tag` produces of `kind` (Pan, Gesture or Pointer), 0 when none. Lock held. */
  uint32_t idOf(uint32_t kind, Tag tag) const;

  std::mutex mutex_;
  std::unordered_map<uint32_t, Slot> slots_;
  /** Per kind (Pan, Gesture, Pointer), the source each view produces: the platform reports by tag. */
  std::unordered_map<Tag, uint32_t> producers_[3];
};

} // namespace facebook::react
