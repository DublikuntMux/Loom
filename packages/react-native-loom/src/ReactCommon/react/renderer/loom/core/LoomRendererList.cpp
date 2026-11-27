/* Copyright (c) Meta Platforms, Inc. and affiliates. */

// LoomRenderer: what the LoomList controller reads from and sends through the tree (see list/LoomListController.cpp).

#include "LoomRenderer.h"
#include "LoomRendererInternals.h"

#if LOOM_RENDERER
namespace facebook::react {

bool LoomRenderer::layoutSizeOf(Tag tag, float& width, float& height) const {
  const auto* node = find(tag);
  if (node == nullptr || node->yogaNode == nullptr) {
    return false;
  }
  width = YGNodeLayoutGetWidth(node->yogaNode);
  height = YGNodeLayoutGetHeight(node->yogaNode);
  return true;
}

std::string LoomRenderer::nativeIdOf(Tag tag) const {
  const auto* node = find(tag);
  if (node == nullptr) {
    return {};
  }
  const auto* value = loom::findProp(node->props, "nativeID");
  return value != nullptr && value->isString() ? value->asString() : std::string();
}

bool LoomRenderer::boolPropOf(Tag tag, const char* name) const {
  const auto* node = find(tag);
  if (node == nullptr) {
    return false;
  }
  const auto* value = loom::findProp(node->props, name);
  return value != nullptr && value->isBool() && value->asBool();
}

void LoomRenderer::emitEvent(Tag tag, const std::string& name, folly::dynamic payload) {
  if (!operations_.dispatchEvent || find(tag) == nullptr) {
    return;
  }
  operations_.dispatchEvent(surfaceId_, tag, name, std::move(payload), RawEvent::Category::Unspecified, false);
}

} // namespace facebook::react
#endif // LOOM_RENDERER
