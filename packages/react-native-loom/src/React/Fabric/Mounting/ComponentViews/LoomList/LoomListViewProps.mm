/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include "LoomListViewProps.h"

#include <folly/dynamic.h>
#include <react/renderer/core/RawProps.h>

namespace facebook::react {

LoomListViewProps::LoomListViewProps(
    const PropsParserContext& context,
    const LoomListViewProps& sourceProps,
    const RawProps& rawProps)
    : ViewProps(context, sourceProps, rawProps),
      // A props update carries only the changed keys (LoomHost.h): everything else is inherited, as ViewProps does.
      // Without this a commit that does not mention `reorderable`, or the core's loom-only patch, resets the field.
      horizontal(sourceProps.horizontal),
      scrollEnabled(sourceProps.scrollEnabled),
      showsIndicator(sourceProps.showsIndicator),
      bounces(sourceProps.bounces),
      reorderable(sourceProps.reorderable),
      centerContent(sourceProps.centerContent),
      snapToInterval(sourceProps.snapToInterval),
      snapToItems(sourceProps.snapToItems),
      scrollEventThrottle(sourceProps.scrollEventThrottle),
      hold(sourceProps.hold),
      contentSize(sourceProps.contentSize),
      map(sourceProps.map),
      offset(sourceProps.offset),
      shift(sourceProps.shift),
      animateTo(sourceProps.animateTo),
      sticky(sourceProps.sticky)
{
  // The `has*` flags are per-update, not inherited: they say whether this update carries a core-written key, so the
  // host applies a one-way write exactly once instead of re-asserting a default (LoomListViewProps.h).
  const auto raw = rawProps.toDynamic();
  if (!raw.isObject()) {
    return;
  }
  const auto boolOf = [&](const char* key, bool fallback) {
    const auto* value = raw.get_ptr(key);
    return value != nullptr && value->isBool() ? value->asBool() : fallback;
  };
  const auto numberOf = [&](const char* key, double fallback) {
    const auto* value = raw.get_ptr(key);
    return value != nullptr && value->isNumber() ? value->asDouble() : fallback;
  };
  const auto arrayOf2 = [&](const char* key, std::array<double, 2>& into) {
    const auto* value = raw.get_ptr(key);
    if (value == nullptr || !value->isArray() || value->size() < 2) {
      return false;
    }
    into[0] = (*value)[0].asDouble();
    into[1] = (*value)[1].asDouble();
    return true;
  };

  horizontal = boolOf("horizontal", horizontal);
  scrollEnabled = boolOf("scrollEnabled", scrollEnabled);
  showsIndicator = boolOf("showsIndicator", showsIndicator);
  bounces = boolOf("bounces", bounces);
  reorderable = boolOf("reorderable", reorderable);
  centerContent = boolOf("centerContent", centerContent);
  snapToInterval = numberOf("snapToInterval", snapToInterval);
  snapToItems = boolOf("snapToItems", snapToItems);
  scrollEventThrottle = static_cast<float>(numberOf("scrollEventThrottle", scrollEventThrottle));

  if (raw.get_ptr("loomHold") != nullptr) {
    hold = boolOf("loomHold", hold);
    hasHold = true;
  }
  if (raw.get_ptr("loomContentSize") != nullptr) {
    contentSize = static_cast<float>(numberOf("loomContentSize", contentSize));
    hasContentSize = true;
  }
  hasMap = arrayOf2("loomMap", map);
  hasOffset = arrayOf2("loomOffset", offset);
  hasShift = arrayOf2("loomShift", shift);
  hasAnimateTo = arrayOf2("loomAnimateTo", animateTo);
  if (const auto* value = raw.get_ptr("loomSticky"); value != nullptr && value->isArray()) {
    hasSticky = true;
    sticky.clear();
    sticky.reserve(value->size());
    for (const auto& item : *value) {
      sticky.push_back(item.asDouble());
    }
  }
}

} // namespace facebook::react
