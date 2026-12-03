/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#pragma once

#include <atomic>

namespace facebook::react {

/**
 * Loom: called on the JavaScript thread right before a native module call is dispatched. The
 * renderer queues the mount of every commit JavaScript made before the call ahead of it, so the call never runs
 * before those commits are mounted, as under Fabric, which mounts in the commit itself (an effect that sets up the
 * keyboard on the main queue ran ahead of the first screen's mount). Null until a Loom renderer installs it.
 */
inline std::atomic<void (*)()>& loomUICallFence() noexcept {
  static std::atomic<void (*)()> fence{nullptr};
  return fence;
}

} // namespace facebook::react
