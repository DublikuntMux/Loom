/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include "LoomValues.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <optional>
#include <stdexcept>

#include <react/renderer/loom/props/LoomProps.h>

namespace facebook::react {

struct LoomValues::Compiled {
  enum class Op : uint8_t { Value, Const, Pick };
  struct Node {
    Op op{Op::Const};
    uint64_t key{0};
    LoomValue literal;
    uint32_t index{0};
    std::vector<uint32_t> options;
  };
  std::vector<Node> nodes;
  uint32_t root{0};
  /** The numeric expressions of `pick` nodes. */
  std::vector<std::shared_ptr<LoomSources::Compiled>> indexes;
  /** The typed channels it reads. */
  std::vector<uint64_t> typedKeys;
  /** Every channel it reads, typed and numeric, counted as wanted while it lives. */
  std::vector<uint64_t> sources;
  folly::dynamic spec;

  ~Compiled() {
    LoomSources::shared().releaseSources(sources);
  }
};

namespace {

struct Written {
  std::mutex mutex;
  LoomProps props;
};

uint32_t push(LoomValues::Compiled& out, LoomValues::Compiled::Node node) {
  out.nodes.push_back(std::move(node));
  return static_cast<uint32_t>(out.nodes.size() - 1);
}

uint32_t parseNode(const folly::dynamic& value, LoomValues::Compiled& out) {
  using Op = LoomValues::Compiled::Op;
  if (!value.isArray() || value.empty() || !value[0].isString()) {
    throw std::invalid_argument("a typed expression node is [operation, ...]");
  }
  const auto& op = value[0].getString();
  LoomValues::Compiled::Node node;
  if (op == "value") {
    if (value.size() != 3 || !value[1].isInt() || !value[2].isInt() || value[2].asInt() < 0 || value[2].asInt() > 255) {
      throw std::invalid_argument("value takes a source id and a channel");
    }
    node.op = Op::Value;
    node.key = (uint64_t{static_cast<uint32_t>(value[1].asInt())} << 8) | static_cast<uint8_t>(value[2].asInt());
    out.sources.push_back(node.key);
    out.typedKeys.push_back(node.key);
  } else if (op == "const") {
    if (value.size() != 2) {
      throw std::invalid_argument("const takes one literal");
    }
    node.op = Op::Const;
    node.literal = LoomValue::fromDynamic(value[1]);
  } else if (op == "pick") {
    if (value.size() != 3 || !value[2].isArray() || value[2].empty()) {
      throw std::invalid_argument("pick takes a numeric expression and a list of nodes");
    }
    auto index = LoomSources::compile(value[1]);
    if (index == nullptr) {
      throw std::invalid_argument("pick's index is not a valid numeric expression");
    }
    node.op = Op::Pick;
    node.index = static_cast<uint32_t>(out.indexes.size());
    out.indexes.push_back(std::move(index));
    for (const auto& option : value[2]) {
      node.options.push_back(parseNode(option, out));
    }
  } else {
    throw std::invalid_argument("unknown typed expression node '" + op + "'");
  }
  return push(out, std::move(node));
}

} // namespace

LoomValues& LoomValues::shared() {
  static LoomValues* instance = new LoomValues();
  return *instance;
}

std::shared_ptr<LoomValues::Compiled> LoomValues::compile(const folly::dynamic& wrapped) {
  const folly::dynamic* expression = &wrapped;
  if (wrapped.isObject()) {
    const auto* version = wrapped.get_ptr("v");
    const auto* body = wrapped.get_ptr("e");
    if (version == nullptr || body == nullptr || !version->isNumber() || version->asDouble() < 1 ||
        version->asDouble() > LoomSources::kSpecVersion) {
      return nullptr;
    }
    expression = body;
  }
  auto compiled = std::make_shared<Compiled>();
  try {
    compiled->root = parseNode(*expression, *compiled);
  } catch (const std::exception&) {
    compiled->sources.clear();
    return nullptr;
  }
  for (const auto& index : compiled->indexes) {
    const auto& keys = LoomSources::sourceKeysOf(index);
    compiled->sources.insert(compiled->sources.end(), keys.begin(), keys.end());
  }
  compiled->spec = *expression;
  LoomSources::used_.store(true, std::memory_order_relaxed);
  LoomSources::shared().retainSources(compiled->sources);
  return compiled;
}

folly::dynamic LoomValues::specOf(const std::shared_ptr<Compiled>& compiled) {
  return compiled->spec;
}

std::vector<std::pair<uint32_t, uint8_t>> LoomValues::inputsOf(const std::shared_ptr<Compiled>& compiled) {
  std::vector<std::pair<uint32_t, uint8_t>> inputs;
  for (const auto key : compiled->sources) {
    inputs.emplace_back(static_cast<uint32_t>(key >> 8), static_cast<uint8_t>(key & 0xff));
  }
  return inputs;
}

LoomValue LoomValues::evaluateLocked(const Compiled& compiled, uint32_t node) const {
  const auto& item = compiled.nodes[node];
  switch (item.op) {
    case Compiled::Op::Const:
      return item.literal;
    case Compiled::Op::Value: {
      const auto found = channels_.find(item.key);
      return found == channels_.end() ? LoomValue() : found->second.value;
    }
    case Compiled::Op::Pick: {
      // The numeric table's lock is taken under this one, never the other way round.
      const double chosen = std::floor(LoomSources::shared().valueOf(compiled.indexes[item.index]));
      const auto last = static_cast<double>(item.options.size() - 1);
      return evaluateLocked(compiled, item.options[static_cast<size_t>(std::clamp(chosen, 0.0, last))]);
    }
  }
  return LoomValue();
}

LoomValue LoomValues::valueOf(const std::shared_ptr<Compiled>& compiled) {
  std::lock_guard lock(mutex_);
  return evaluateLocked(*compiled, compiled->root);
}

template <typename Queue>
void LoomValues::refreshLocked(Listener& listener, const LoomValue* known, Queue& queue) {
  LoomValue value = known != nullptr ? *known : evaluateLocked(*listener.compiled, listener.compiled->root);
  if (listener.last.identical(value) || listener.last == value) {
    return;
  }
  listener.last = value;
  queue.push_back({listener.callback, std::move(value), listener.onUIThread});
}

void LoomValues::deliver(Pending& pending) {
  if (pending.onUIThread) {
    LoomSources::shared().postToUI([callback = std::move(pending.callback), value = std::move(pending.value)] { (*callback)(value); });
  } else {
    (*pending.callback)(pending.value);
  }
}

namespace {

/** The deliveries of one publish: a few live on the stack, more spill to the heap. */
struct PendingQueue {
  static constexpr size_t kInline = 4;
  void push_back(LoomValues::PendingItem&& item) {
    if (count < kInline) {
      inlined[count++] = std::move(item);
    } else {
      spill.push_back(std::move(item));
    }
  }
  std::array<LoomValues::PendingItem, kInline> inlined;
  size_t count{0};
  std::vector<LoomValues::PendingItem> spill;
};

} // namespace

void LoomValues::publish(uint32_t sourceId, uint8_t channel, LoomValue value) {
  LoomSources::used_.store(true, std::memory_order_relaxed);
  const auto key = (uint64_t{sourceId} << 8) | channel;
  std::optional<PendingQueue> queue;
  {
    std::lock_guard lock(mutex_);
    auto& slot = channels_[key];
    if (slot.written && (slot.value.identical(value) || slot.value == value)) {
      return;
    }
    slot.value = std::move(value);
    slot.written = true;
    if (slot.readers.empty()) {
      return;
    }
    queue.emplace();
    for (const auto& reader : slot.readers) {
      refreshLocked(*reader, reader->direct ? &slot.value : nullptr, *queue);
    }
  }
  for (size_t i = 0; i < queue->count; i++) {
    deliver(queue->inlined[i]);
  }
  for (auto& pending : queue->spill) {
    deliver(pending);
  }
}

LoomValue LoomValues::read(uint32_t sourceId, uint8_t channel) {
  std::lock_guard lock(mutex_);
  const auto found = channels_.find((uint64_t{sourceId} << 8) | channel);
  return found == channels_.end() ? LoomValue() : found->second.value;
}

void LoomValues::reevaluate(uint32_t id) {
  PendingQueue queue;
  {
    std::lock_guard lock(mutex_);
    const auto found = listeners_.find(id);
    if (found == listeners_.end()) {
      return;
    }
    refreshLocked(*found->second, nullptr, queue);
  }
  for (size_t i = 0; i < queue.count; i++) {
    deliver(queue.inlined[i]);
  }
}

uint32_t LoomValues::addListener(const std::shared_ptr<Compiled>& compiled, Callback callback, bool onUIThread, bool deliverNow) {
  auto listener = std::make_shared<Listener>();
  listener->compiled = compiled;
  listener->callback = std::make_shared<const Callback>(std::move(callback));
  listener->onUIThread = onUIThread;
  listener->direct = compiled->nodes[compiled->root].op == Compiled::Op::Value;
  uint32_t id = 0;
  Pending now;
  {
    std::lock_guard lock(mutex_);
    id = nextListener_++;
    listener->id = id;
    listener->last = evaluateLocked(*compiled, compiled->root);
    for (const auto key : compiled->typedKeys) {
      channels_[key].readers.push_back(listener);
    }
    if (deliverNow) {
      now = {listener->callback, listener->last, onUIThread};
    }
    listeners_[id] = listener;
  }
  // A `pick` follows its numeric expression: an observer of it re-evaluates this listener.
  std::vector<uint32_t> numeric;
  for (const auto& index : compiled->indexes) {
    numeric.push_back(LoomSources::shared().observe(index, [this, id](double) { reevaluate(id); }, false));
  }
  if (!numeric.empty()) {
    std::lock_guard lock(mutex_);
    listener->numericObservers = std::move(numeric);
  }
  if (deliverNow) {
    deliver(now);
  }
  return id;
}

void LoomValues::removeListener(uint32_t id) {
  std::shared_ptr<Listener> listener;
  {
    std::lock_guard lock(mutex_);
    const auto found = listeners_.find(id);
    if (found == listeners_.end()) {
      return;
    }
    listener = std::move(found->second);
    listeners_.erase(found);
    for (const auto key : listener->compiled->typedKeys) {
      if (const auto channel = channels_.find(key); channel != channels_.end()) {
        auto& readers = channel->second.readers;
        readers.erase(std::remove(readers.begin(), readers.end(), listener), readers.end());
      }
    }
  }
  for (const auto observer : listener->numericObservers) {
    LoomSources::shared().unobserve(observer);
  }
}

uint32_t LoomValues::observe(const std::shared_ptr<Compiled>& compiled, Callback callback, bool onUIThread) {
  return addListener(compiled, std::move(callback), onUIThread, false);
}

void LoomValues::unobserve(uint32_t id) {
  removeListener(id);
}

uint64_t LoomValues::bind(Tag tag, std::vector<std::pair<std::string, std::shared_ptr<Compiled>>> entries) {
  LoomSources::used_.store(true, std::memory_order_relaxed);
  Binding binding;
  binding.tag = tag;
  uint64_t token = 0;
  {
    std::lock_guard lock(mutex_);
    token = nextBinding_++;
  }
  for (auto& [name, compiled] : entries) {
    const auto key = LoomPropKeys::idOf(name);
    binding.keys.push_back(key);
    // One props object per entry, overwritten in place: once the frame that carried it is applied it is ours alone
    // again and the next value costs no allocation.
    auto written = std::make_shared<Written>();
    binding.listeners.push_back(addListener(
        compiled,
        [tag, key, written](const LoomValue& value) {
          LoomSources::Frame frame;
          frame.reserve(1);
          {
            std::lock_guard lock(written->mutex);
            written->props.set(key, value);
            frame.emplace_back(tag, written->props);
          }
          LoomSources::applyLayout(std::move(frame));
        },
        false,
        true));
  }
  {
    std::lock_guard lock(mutex_);
    bindingsByTag_[tag].insert(token);
    bindings_[token] = std::move(binding);
    bound_.fetch_add(1, std::memory_order_relaxed);
  }
  return token;
}

void LoomValues::unbind(uint64_t token) {
  Binding binding;
  {
    std::lock_guard lock(mutex_);
    const auto found = bindings_.find(token);
    if (found == bindings_.end()) {
      return;
    }
    binding = std::move(found->second);
    bindings_.erase(found);
    bound_.fetch_sub(1, std::memory_order_relaxed);
    if (const auto byTag = bindingsByTag_.find(binding.tag); byTag != bindingsByTag_.end()) {
      byTag->second.erase(token);
      if (byTag->second.empty()) {
        bindingsByTag_.erase(byTag);
      }
    }
  }
  for (const auto id : binding.listeners) {
    removeListener(id);
  }
}

void LoomValues::dropTag(Tag tag) {
  std::vector<uint64_t> tokens;
  {
    std::lock_guard lock(mutex_);
    const auto found = bindingsByTag_.find(tag);
    if (found == bindingsByTag_.end()) {
      return;
    }
    tokens.assign(found->second.begin(), found->second.end());
  }
  for (const auto token : tokens) {
    unbind(token);
  }
}

bool LoomValues::owns(Tag tag, LoomPropKey key) const {
  if (bound_.load(std::memory_order_relaxed) == 0) {
    return false;
  }
  std::lock_guard lock(mutex_);
  const auto byTag = bindingsByTag_.find(tag);
  if (byTag == bindingsByTag_.end()) {
    return false;
  }
  for (const auto token : byTag->second) {
    const auto& keys = bindings_.at(token).keys;
    if (std::find(keys.begin(), keys.end(), key) != keys.end()) {
      return true;
    }
  }
  return false;
}

void LoomValues::endInstance() {
  std::unordered_map<uint32_t, std::shared_ptr<Listener>> listeners;
  {
    std::lock_guard lock(mutex_);
    listeners = std::move(listeners_);
    listeners_.clear();
    channels_.clear();
    bindings_.clear();
    bindingsByTag_.clear();
    bound_.store(0, std::memory_order_relaxed);
  }
  for (const auto& [id, listener] : listeners) {
    for (const auto observer : listener->numericObservers) {
      LoomSources::shared().unobserve(observer);
    }
  }
}

} // namespace facebook::react
