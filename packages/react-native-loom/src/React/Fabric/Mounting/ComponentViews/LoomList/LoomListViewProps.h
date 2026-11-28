/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#pragma once

#include <array>
#include <vector>

#include <react/renderer/components/view/ViewProps.h>

namespace facebook::react {

/**
 * `LoomListView`'s props: the ordinary View props plus what the list core writes as host commands (the `loom*` keys,
 * LoomListController.cpp `publishHostProps`) and the app's list settings. The interop host could read these through a
 * classic ViewManager; a Fabric component view needs its own props class to see them.
 */
class LoomListViewProps final : public ViewProps {
 public:
  LoomListViewProps() = default;
  LoomListViewProps(const PropsParserContext& context, const LoomListViewProps& sourceProps, const RawProps& rawProps);

  bool horizontal{false};
  bool scrollEnabled{true};
  bool showsIndicator{true};
  bool bounces{true};
  bool reorderable{false};
  bool centerContent{false};
  double snapToInterval{0};
  bool snapToItems{false};
  float scrollEventThrottle{0};

  // The static store (plan 8: the state) and the core's commands. A JS commit rebuilds this props object from the
  // JS-side tree, where the core's writes never appear, so each `has*` flag records whether this update actually
  // carries the key: the host applies a loom field only when it is present, never from a reparsed default (the same
  // reason Android's view manager is only called for changed props).
  bool hold{true};
  bool hasHold{false};
  float contentSize{0};
  bool hasContentSize{false};
  bool hasMap{false};
  /** [x0, bias]. */
  std::array<double, 2> map{};
  bool hasOffset{false};
  /** [offset, sequence]. */
  std::array<double, 2> offset{};
  bool hasShift{false};
  /** [shift, sequence]. */
  std::array<double, 2> shift{};
  bool hasAnimateTo{false};
  /** [offset, sequence]. */
  std::array<double, 2> animateTo{};
  /** [present, tag, flowStart, size, nextStart]. */
  std::vector<double> sticky;
  bool hasSticky{false};
};

} // namespace facebook::react
