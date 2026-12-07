/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#pragma once

#include <atomic>
#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#include <folly/dynamic.h>
#include <react/renderer/core/ReactPrimitives.h>
#include <react/renderer/loom/props/LoomProps.h>

#include "LoomSources.h"

namespace facebook::react {

/**
 * Typed native values: sources whose channels hold a `LoomValue` (a string, a boolean, an array, an object), and
 * typed expressions over them. It is a separate path from `LoomSources`' numbers: a numeric source, expression or
 * binding never touches it, so the number fast path costs what it did.
 *
 * A typed expression (`{v: 1, e: node}`, or a bare node) is one of
 *   ["value", sourceId, channel]               a typed source's channel
 *   ["const", literal]                         any JSON value
 *   ["pick", numericExpression, [node, ...]]  the node at the numeric expression's value (floored, clamped), so a
 *                                              number chooses among typed values
 * Typed bindings write a prop of a view with the value, through the props lane (the way a bound layout length is
 * written). They are independent of the numeric bindings: do not bind one key both ways.
 */
class LoomValues {
 public:
  static LoomValues& shared();

  struct Compiled;
  /** Nullptr when `spec` is malformed, a newer version, or has a node this version does not know. */
  static std::shared_ptr<Compiled> compile(const folly::dynamic& spec);
  static folly::dynamic specOf(const std::shared_ptr<Compiled>& compiled);
  /** The `(source id, channel)` typed channels and the numeric channels it reads. */
  static std::vector<std::pair<uint32_t, uint8_t>> inputsOf(const std::shared_ptr<Compiled>& compiled);

  /** Stores a typed channel's value from any thread and updates what reads it. A value equal to the stored one is not an update. */
  void publish(uint32_t sourceId, uint8_t channel, LoomValue value);
  /** A channel's value now (null before anything published it). */
  LoomValue read(uint32_t sourceId, uint8_t channel);
  LoomValue valueOf(const std::shared_ptr<Compiled>& compiled);

  using Callback = std::function<void(const LoomValue&)>;
  /** `callback(value)` whenever the expression's value changes; with `onUIThread` in the UI thread's next frame. */
  uint32_t observe(const std::shared_ptr<Compiled>& compiled, Callback callback, bool onUIThread);
  void unobserve(uint32_t id);

  /**
   * Writes each entry's prop of `tag` with its expression's value now and every time it changes. The token is for
   * `unbind`. A view's deletion ends them all (`dropTag`).
   */
  uint64_t bind(Tag tag, std::vector<std::pair<std::string, std::shared_ptr<Compiled>>> entries);
  void unbind(uint64_t token);
  void dropTag(Tag tag);
  /** Whether a typed binding writes `key` of `tag`, so a transition never animates it. */
  bool owns(Tag tag, LoomPropKey key) const;

  /** The instance ended: drops the typed values, observers and bindings. */
  void endInstance();

 private:
  struct Listener {
    std::shared_ptr<Compiled> compiled;
    Callback callback;
    bool onUIThread{false};
    LoomValue last;
    std::vector<uint32_t> numericObservers;
  };
  struct Binding {
    Tag tag{0};
    std::vector<uint32_t> listeners;
    std::vector<LoomPropKey> keys;
  };

  uint32_t addListener(const std::shared_ptr<Compiled>& compiled, Callback callback, bool onUIThread, bool deliverNow);
  void removeListener(uint32_t id);
  void reevaluate(uint32_t id);
  LoomValue evaluate(const Compiled& compiled, uint32_t node);

  mutable std::mutex mutex_;
  std::unordered_map<uint64_t, LoomValue> values_;
  std::unordered_map<uint32_t, Listener> listeners_;
  std::unordered_map<uint64_t, std::unordered_set<uint32_t>> dependents_;
  std::unordered_map<uint64_t, Binding> bindings_;
  std::unordered_map<Tag, std::unordered_set<uint64_t>> bindingsByTag_;
  std::atomic<int> bound_{0};
  uint32_t nextListener_{1};
  uint64_t nextBinding_{1};
};

} // namespace facebook::react
