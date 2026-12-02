/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#include "LoomSignalTable.h"

#if LOOM_RENDERER

#include <algorithm>

namespace facebook::react {

uint32_t LoomSignalTable::signalOf(Tag tag, LoomPropKey key) const {
  const auto tags = byTag_.find(tag);
  if (tags == byTag_.end()) {
    return 0;
  }
  for (const auto signalId : tags->second) {
    const auto signal = bySignal_.find(signalId);
    if (signal == bySignal_.end()) {
      continue;
    }
    for (const auto& binding : signal->second) {
      if (binding.tag == tag && binding.key == key) {
        return signalId;
      }
    }
  }
  return 0;
}

void LoomSignalTable::bind(Tag tag, std::string name, uint32_t signalId) {
  const auto key = LoomPropKeys::idOf(name);
  if (const auto existing = signalOf(tag, key); existing != 0) {
    if (existing == signalId) {
      return; // idempotent
    }
    auto previous = bySignal_.find(existing);
    if (previous != bySignal_.end()) {
      auto& bindings = previous->second;
      bindings.erase(
          std::remove_if(
              bindings.begin(),
              bindings.end(),
              [tag, key](const Binding& binding) {
                return binding.tag == tag && binding.key == key;
              }),
          bindings.end());
      if (bindings.empty()) {
        values_.erase(existing);
        bySignal_.erase(previous);
      }
    }
    auto& tags = byTag_[tag];
    tags.erase(
        std::remove(tags.begin(), tags.end(), existing), tags.end());
  }
  bySignal_[signalId].push_back(Binding{tag, key});
  auto& tags = byTag_[tag];
  if (std::find(tags.begin(), tags.end(), signalId) == tags.end()) {
    tags.push_back(signalId);
  }
}

void LoomSignalTable::unbindTag(Tag tag) {
  const auto tags = byTag_.find(tag);
  if (tags == byTag_.end()) {
    return;
  }
  for (const auto signalId : tags->second) {
    const auto signal = bySignal_.find(signalId);
    if (signal == bySignal_.end()) {
      continue;
    }
    auto& bindings = signal->second;
    bindings.erase(
        std::remove_if(
            bindings.begin(),
            bindings.end(),
            [tag](const Binding& binding) { return binding.tag == tag; }),
        bindings.end());
    if (bindings.empty()) {
      values_.erase(signalId);
      bySignal_.erase(signal);
    }
  }
  byTag_.erase(tags);
}

void LoomSignalTable::set(uint32_t signalId, LoomValue value) {
  values_[signalId] = std::move(value);
  if (pendingSet_.insert(signalId).second) {
    pending_.push_back(signalId);
  }
}

std::vector<LoomSignalTable::Patch> LoomSignalTable::takePending() {
  std::vector<Patch> patches;
  if (pending_.empty()) {
    return patches;
  }
  std::unordered_map<Tag, LoomProps> byTag;
  std::vector<Tag> order;
  for (const auto signalId : pending_) {
    const auto signal = bySignal_.find(signalId);
    const auto value = values_.find(signalId);
    if (signal == bySignal_.end() || value == values_.end()) {
      continue;
    }
    for (const auto& binding : signal->second) {
      auto entry = byTag.find(binding.tag);
      if (entry == byTag.end()) {
        order.push_back(binding.tag);
        entry = byTag.emplace(binding.tag, LoomProps()).first;
      }
      if (binding.key == LoomKey::Transform && value->second.isArray()) {
        // A transform is kept parsed, as a commit stores it.
        auto* transform = LoomTransform::parse(*value->second.array());
        entry->second.set(binding.key, transform != nullptr ? LoomValue::adopt(transform) : value->second);
      } else {
        entry->second.set(binding.key, value->second);
      }
    }
  }
  pending_.clear();
  pendingSet_.clear();
  patches.reserve(order.size());
  for (const auto tag : order) {
    patches.emplace_back(tag, std::move(byTag[tag]));
  }
  return patches;
}

const std::unordered_set<std::string>& LoomSignalTable::paintKeys() {
  // The one list of the paint-only lane (`isConservativePaintOnlyPatch` reads it too). A key belongs
  // here only if changing its value can neither change layout nor change which views exist: no
  // Yoga input, no text input, and nothing `isLayoutOnlyView` reads except through
  // `paintPatchMayFlatten`, which sends a patch that could flatten the view to the full commit.
  // `zIndex` stays out: it reorders siblings, which needs the mounting diff.
  static const std::unordered_set<std::string> keys = {
      "opacity",
      "backgroundColor",
      "transform",
      "transformOrigin",
      "tintColor",
      "color",
      "shadowColor",
      "shadowOpacity",
      "shadowRadius",
      "backfaceVisibility",
      "borderColor",
      "borderTopColor",
      "borderRightColor",
      "borderBottomColor",
      "borderLeftColor",
      "borderStartColor",
      "borderEndColor",
      "borderBlockColor",
      "borderBlockStartColor",
      "borderBlockEndColor"};
  return keys;
}

} // namespace facebook::react

#endif // LOOM_RENDERER
