/* Copyright (c) Meta Platforms, Inc. and affiliates. */

// LoomRenderer: single-child list edits (see `insertChildTag` in the header).

#include <algorithm>

#include "LoomRenderer.h"

#if LOOM_RENDERER
namespace facebook::react {

bool LoomRenderer::insertChildTag(Tag parentTag, Tag childTag, Tag beforeTag) {
  auto* parent = find(parentTag);
  if (parent == nullptr || childTag == parentTag || childTag == beforeTag) {
    return false;
  }
  auto* child = find(childTag);
  auto* rawText = child == nullptr ? findRawText(childTag) : nullptr;
  if (child == nullptr && rawText == nullptr) {
    return false;
  }
  // Checked before anything moves, so a bad `beforeTag` leaves the tree as it was.
  if (beforeTag != 0 &&
      std::find(parent->children.begin(), parent->children.end(), beforeTag) ==
          parent->children.end()) {
    return false;
  }
  if (parentOfAny(childTag) != 0) {
    if (child != nullptr) {
      detachFromParent(*child);
    } else {
      detachRawTextFromParent(*rawText);
    }
  }
  auto& list = parent->children;
  list.insert(
      beforeTag == 0 ? list.end()
                     : std::find(list.begin(), list.end(), beforeTag),
      childTag);
  if (child != nullptr) {
    child->parent = parentTag;
    // Its context (inside text, host parent) may differ under the new parent.
    child->preparedOnce = false;
    markNeedsPrepare(*child);
  } else {
    rawText->parent = parentTag;
  }
  parent->childrenDirty = true;
  markNeedsPrepare(*parent);
  markTextDirty(childTag);
  markTextDirty(parentTag);
  return true;
}

bool LoomRenderer::removeChildTag(Tag parentTag, Tag childTag) {
  auto* parent = find(parentTag);
  if (parent == nullptr) {
    return false;
  }
  auto& list = parent->children;
  const auto position = std::find(list.begin(), list.end(), childTag);
  if (position == list.end()) {
    return false;
  }
  list.erase(position);
  parent->childrenDirty = true;
  markNeedsPrepare(*parent);
  // The node leaves the tree; the commit's reachability pass drops it and its subtree.
  if (parentOfAny(childTag) == parentTag) {
    if (auto* child = find(childTag); child != nullptr) {
      child->parent = 0;
    } else if (auto* rawText = findRawText(childTag); rawText != nullptr) {
      rawText->parent = 0;
    }
    noteOrphanCandidate(childTag);
  }
  markTextDirty(parentTag);
  return true;
}

} // namespace facebook::react
#endif // LOOM_RENDERER
