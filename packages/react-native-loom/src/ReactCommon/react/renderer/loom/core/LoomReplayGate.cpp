/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#include "LoomReplayGate.h"

#if LOOM_RENDERER

namespace facebook::react {

bool LoomReplayGate::claimFirstSurface(std::atomic<SurfaceId>& claim, SurfaceId surfaceId) {
  SurfaceId expected = 0;
  if (claim.compare_exchange_strong(expected, surfaceId)) {
    return true;
  }
  return expected == surfaceId;
}

std::atomic<SurfaceId>& LoomReplayGate::processClaim() {
  static std::atomic<SurfaceId> claim{0};
  return claim;
}

bool LoomReplayGate::appKeyMatches(
    const std::string& snapshotAppKey,
    const std::string& surfaceAppKey) {
  return snapshotAppKey == surfaceAppKey;
}

bool LoomReplayGate::begin() {
  if (phase_ != Phase::None) {
    return false;
  }
  phase_ = Phase::InFlight;
  return true;
}

void LoomReplayGate::skip() {
  phase_ = Phase::Failed;
}

void LoomReplayGate::fail() {
  if (phase_ != Phase::Cancelled) {
    phase_ = Phase::Failed;
  }
}

void LoomReplayGate::timeout() {
  if (phase_ == Phase::InFlight) {
    phase_ = Phase::Cancelled;
  }
}

LoomReplayGate::Finish LoomReplayGate::finish(bool hydrated) {
  if (phase_ == Phase::Cancelled) {
    return Finish::ClearTree;
  }
  if (!hydrated) {
    phase_ = Phase::Failed;
    return Finish::ClearTree;
  }
  phase_ = Phase::Done;
  return Finish::Done;
}

} // namespace facebook::react

#endif // LOOM_RENDERER
