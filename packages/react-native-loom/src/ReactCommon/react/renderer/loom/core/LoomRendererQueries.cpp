/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#ifdef LOOM_RENDERER
#include "LoomRenderer.h"

#include <yoga/Yoga.h>

namespace facebook::react {

LoomPropKey loomWhenKey() {
  static std::atomic<LoomPropKey> cached{0};
  auto key = cached.load(std::memory_order_relaxed);
  if (key == 0) {
    key = LoomPropKeys::find("when");
    if (key != 0) {
      cached.store(key, std::memory_order_relaxed);
    }
  }
  return key;
}

namespace {

constexpr size_t kMaxEntries = 64;

bool matches(const LoomValue& entry, float width, float height) {
  const auto bound = [&](const char* name, float size, bool minimum) {
    const auto* value = entry.get(name);
    if (value == nullptr || value->isNull()) {
      return true;
    }
    if (!value->isNumber()) {
      return false; // an invalid bound never matches (development reports it)
    }
    return minimum ? size >= value->asDouble() : size <= value->asDouble();
  };
  return bound("minWidth", width, true) && bound("maxWidth", width, false) && bound("minHeight", height, true) &&
      bound("maxHeight", height, false);
}

/** The matched entries' style as props, later entries winning. */
LoomProps overlayOf(const LoomValue& spec, uint64_t mask) {
  LoomProps overlay;
  const auto* entries = spec.array();
  if (entries == nullptr) {
    return overlay;
  }
  for (size_t i = 0; i < entries->items.size() && i < kMaxEntries; ++i) {
    if ((mask & (uint64_t{1} << i)) == 0) {
      continue;
    }
    const auto* style = entries->items[i].get("style");
    const auto* object = style != nullptr ? style->object() : nullptr;
    if (object == nullptr) {
      continue;
    }
    for (const auto& [name, value] : object->items) {
      const auto key = LoomPropKeys::find(name);
      if (key == 0) {
        continue; // never registered: no view takes it (development reports it)
      }
      overlay.set(key, key == LoomKey::Transform ? LoomValue::fromDynamic(value.toDynamic(), true) : value);
    }
  }
  return overlay;
}

/** The content box of `node`'s Yoga parent: the space the parent lays its children out in. */
bool parentContentSize(YGNodeConstRef node, float& width, float& height) {
  auto parent = YGNodeGetParent(const_cast<YGNodeRef>(node));
  if (parent == nullptr) {
    return false;
  }
  width = YGNodeLayoutGetWidth(parent) - YGNodeLayoutGetPadding(parent, YGEdgeLeft) -
      YGNodeLayoutGetPadding(parent, YGEdgeRight) - YGNodeLayoutGetBorder(parent, YGEdgeLeft) -
      YGNodeLayoutGetBorder(parent, YGEdgeRight);
  height = YGNodeLayoutGetHeight(parent) - YGNodeLayoutGetPadding(parent, YGEdgeTop) -
      YGNodeLayoutGetPadding(parent, YGEdgeBottom) - YGNodeLayoutGetBorder(parent, YGEdgeTop) -
      YGNodeLayoutGetBorder(parent, YGEdgeBottom);
  return true;
}

} // namespace

bool LoomRenderer::mergeQueryProps(Node& node, const LoomProps& patch) {
  const auto whenKey = loomWhenKey();
  if (whenKey != 0) {
    if (const auto* spec = patch.get(whenKey)) {
      if (!spec->isNull()) {
        if (node.query == nullptr) {
          node.query = std::make_unique<LoomQueryState>();
        }
        node.query->spec = *spec;
        node.query->force = true;
        queryNodes_.insert(node.tag);
      } else if (node.query != nullptr) {
        node.query->spec = LoomValue();
        node.query->force = true; // restores what it overrode, then goes
      }
    }
  }
  if (node.query == nullptr || node.query->applied.empty()) {
    return false;
  }
  auto& query = *node.query;
  if (const auto* style = patch.get(LoomKey::Style); style != nullptr && style->isNull()) {
    query.force = true; // the Yoga style reset clears overridden keys too
  }
  LoomProps rest;
  bool diverted = false;
  for (const auto& entry : patch) {
    if (query.applied.get(entry.key) != nullptr) {
      query.base.set(entry.key, entry.value); // React's value, shown again when no entry sets the key
      diverted = true;
    } else {
      rest.set(entry.key, entry.value);
    }
  }
  if (!diverted) {
    return false;
  }
  mergePropsNow(node, rest);
  return true;
}

bool LoomRenderer::resolveQueries() {
  bool changed = false;
  for (auto it = queryNodes_.begin(); it != queryNodes_.end();) {
    auto* node = find(*it);
    if (node == nullptr || node->query == nullptr) {
      it = queryNodes_.erase(it);
      continue;
    }
    auto& query = *node->query;
    uint64_t mask = 0;
    float width = 0;
    float height = 0;
    if (const auto* entries = query.spec.array();
        entries != nullptr && node->yogaNode != nullptr && parentContentSize(node->yogaNode, width, height)) {
      for (size_t i = 0; i < entries->items.size() && i < kMaxEntries; ++i) {
        if (matches(entries->items[i], width, height)) {
          mask |= uint64_t{1} << i;
        }
      }
    }
    if (mask == query.mask && !query.force) {
      ++it;
      continue;
    }
    const auto overlay = overlayOf(query.spec, mask);
    LoomProps patch;
    LoomProps base;
    for (const auto& entry : overlay) {
      if (const auto* kept = query.base.get(entry.key); kept != nullptr && query.applied.get(entry.key) != nullptr) {
        base.set(entry.key, *kept);
      } else {
        const auto* current = node->props.get(entry.key);
        base.set(entry.key, current != nullptr ? *current : LoomValue());
      }
      const auto* current = node->props.get(entry.key);
      if (current == nullptr || *current != entry.value) {
        patch.set(entry.key, entry.value);
      }
    }
    for (const auto& entry : query.applied) {
      if (overlay.get(entry.key) == nullptr) {
        const auto* kept = query.base.get(entry.key);
        patch.set(entry.key, kept != nullptr ? *kept : LoomValue());
      }
    }
    query.applied = overlay;
    query.base = std::move(base);
    query.mask = mask;
    query.force = false;
    if (!patch.empty()) {
      queryWrite_ = true;
      mergePropsNow(*node, patch);
      queryWrite_ = false;
      node->shape.reset(); // the shape's cached Yoga style is React's, not the overlay's
      refreshStyle(*node); // as a React update does after merging: the Yoga style and text follow the props
      markTextDirty(node->tag);
      changed = true;
    }
    if (query.spec.isNull() && query.applied.empty()) {
      node->query.reset();
      it = queryNodes_.erase(it);
    } else {
      ++it;
    }
  }
  return changed;
}

} // namespace facebook::react
#endif // LOOM_RENDERER
