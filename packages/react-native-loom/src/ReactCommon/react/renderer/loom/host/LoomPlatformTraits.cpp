/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#include "LoomPlatformTraits.h"

namespace facebook::react {

std::atomic<const LoomPlatformTraits*> LoomPlatformTraits::installed_{nullptr};

} // namespace facebook::react
