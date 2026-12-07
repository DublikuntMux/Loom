/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include "LoomValues.h"

#include <algorithm>
#include <cmath>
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
  /** Every channel it reads, typed and numeric, counted as wanted while it lives. */
  std::vector<uint64_t> sources;
  folly::dynamic spec;

  ~Compiled() {
    LoomSources::shared().releaseSources(sources);
  }
};

namespace {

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

LoomValue LoomValues::evaluate(const Compiled& compiled, uint32_t node) {
  const auto& item = compiled.nodes[node];
  switch (item.op) {
    case Compiled::Op::Const:
      return item.literal;
    case Compiled::Op::Value: {
      std::lock_guard lock(mutex_);
      const auto found = values_.find(item.key);
      return found == values_.end() ? LoomValue() : found->second;
    }
    case Compiled::Op::Pick: {
      const double chosen = std::floor(LoomSources::shared().valueOf(compiled.indexes[item.index]));
      const auto last = static_cast<double>(item.options.size() - 1);
      return evaluate(compiled, item.options[static_cast<size_t>(std::clamp(chosen, 0.0, last))]);
    }
  }
  return LoomValue();
}

LoomValue LoomValues::valueOf(const std::shared_ptr<Compiled>& compiled) {
  return evaluate(*compiled, compiled->root);
}

void LoomValues::publish(uint32_t sourceId, uint8_t channel, LoomValue value) {
  LoomSources::used_.store(true, std::memory_order_relaxed);
  const auto key = (uint64_t{sourceId} << 8) | channel;
  std::vector<uint32_t> affected;
  {
    std::lock_guard lock(mutex_);
    const auto found = values_.find(key);
    if (found != values_.end() && (found->second.identical(value) || found->second == value)) {
      return;
    }
    values_[key] = std::move(value);
    if (const auto readers = dependents_.find(key); readers != dependents_.end()) {
      affected.assign(readers->second.begin(), readers->second.end());
    }
  }
  for (const auto id : affected) {
    reevaluate(id);
  }
}

LoomValue LoomValues::read(uint32_t sourceId, uint8_t channel) {
  std::lock_guard lock(mutex_);
  const auto found = values_.find((uint64_t{sourceId} << 8) | channel);
  return found == values_.end() ? LoomValue() : found->second;
}

void LoomValues::reevaluate(uint32_t id) {
  std::shared_ptr<Compiled> compiled;
  {
    std::lock_guard lock(mutex_);
    const auto found = listeners_.find(id);
    if (found == listeners_.end()) {
      return;
    }
    compiled = found->second.compiled;
  }
  auto value = evaluate(*compiled, compiled->root);
  Callback callback;
  bool ui = false;
  {
    std::lock_guard lock(mutex_);
    const auto found = listeners_.find(id);
    if (found == listeners_.end() || found->second.last.identical(value) || found->second.last == value) {
      return;
    }
    found->second.last = value;
    callback = found->second.callback;
    ui = found->second.onUIThread;
  }
  if (ui) {
    LoomSources::shared().postToUI([callback, value = std::move(value)] { callback(value); });
  } else {
    callback(value);
  }
}

uint32_t LoomValues::addListener(const std::shared_ptr<Compiled>& compiled, Callback callback, bool onUIThread, bool deliverNow) {
  Listener listener;
  listener.compiled = compiled;
  listener.callback = callback;
  listener.onUIThread = onUIThread;
  listener.last = evaluate(*compiled, compiled->root);
  auto last = listener.last;
  uint32_t id = 0;
  {
    std::lock_guard lock(mutex_);
    id = nextListener_++;
    for (const auto key : compiled->sources) {
      dependents_[key].insert(id);
    }
    listeners_[id] = std::move(listener);
  }
  // A `pick` follows its numeric expression: an observer of it re-evaluates this listener.
  std::vector<uint32_t> numeric;
  for (const auto& index : compiled->indexes) {
    numeric.push_back(LoomSources::shared().observe(index, [this, id](double) { reevaluate(id); }, false));
  }
  {
    std::lock_guard lock(mutex_);
    if (const auto found = listeners_.find(id); found != listeners_.end()) {
      found->second.numericObservers = std::move(numeric);
    }
  }
  if (deliverNow) {
    if (onUIThread) {
      LoomSources::shared().postToUI([callback, last = std::move(last)] { callback(last); });
    } else {
      callback(last);
    }
  }
  return id;
}

void LoomValues::removeListener(uint32_t id) {
  Listener listener;
  {
    std::lock_guard lock(mutex_);
    const auto found = listeners_.find(id);
    if (found == listeners_.end()) {
      return;
    }
    for (const auto key : found->second.compiled->sources) {
      if (const auto readers = dependents_.find(key); readers != dependents_.end()) {
        readers->second.erase(id);
      }
    }
    listener = std::move(found->second);
    listeners_.erase(found);
  }
  for (const auto observer : listener.numericObservers) {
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
    binding.listeners.push_back(addListener(
        compiled,
        [tag, key](const LoomValue& value) {
          LoomProps props;
          props.set(key, value);
          LoomSources::applyLayout({{tag, std::move(props)}});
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
  std::unordered_map<uint32_t, Listener> listeners;
  {
    std::lock_guard lock(mutex_);
    listeners = std::move(listeners_);
    listeners_.clear();
    values_.clear();
    dependents_.clear();
    bindings_.clear();
    bindingsByTag_.clear();
    bound_.store(0, std::memory_order_relaxed);
  }
  for (const auto& [id, listener] : listeners) {
    for (const auto observer : listener.numericObservers) {
      LoomSources::shared().unobserve(observer);
    }
  }
}

} // namespace facebook::react
