/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include "LoomRenderer.h"
#include "LoomRendererInternals.h"
#include <react/renderer/core/LayoutableShadowNode.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <functional>
#include <limits>
#include <string>
#include <utility>

#if LOOM_RENDERER
namespace facebook::react {
namespace {

using loom::findProp;
using loom::numberProp;
using loom::propsFromValue;
using loom::requireArguments;
using loom::stringProp;



} // namespace

/**
 * `pointerEvents` gates both whether a node can be hit itself and whether its
 * children can, exactly as `ConcreteViewShadowNode` decides it. An unset or
 * unrecognized value is `auto`, which allows both.
 */
namespace {
constexpr int kPointerEventsAuto = 0;
constexpr int kPointerEventsBoxNone = 1;
constexpr int kPointerEventsBoxOnly = 2;
constexpr int kPointerEventsNone = 3;

int pointerEventsOf(const LoomProps& props) {
  const auto* value = props.get(LoomKey::PointerEvents);
  if (value == nullptr || !value->isString()) {
    return kPointerEventsAuto;
  }
  const auto& name = value->getString();
  if (name == "box-none") {
    return kPointerEventsBoxNone;
  }
  if (name == "box-only") {
    return kPointerEventsBoxOnly;
  }
  if (name == "none") {
    return kPointerEventsNone;
  }
  return kPointerEventsAuto;
}

struct DirectScrollOffset {
  float x{0};
  float y{0};
};

DirectScrollOffset scrollOffsetOf(const LoomProps& props) {
  DirectScrollOffset offset;
  if (const auto* value = findProp(props, "scrollLeft");
      value != nullptr && value->isNumber()) {
    offset.x = static_cast<float>(value->asDouble());
  }
  if (const auto* value = findProp(props, "scrollTop");
      value != nullptr && value->isNumber()) {
    offset.y = static_cast<float>(value->asDouble());
  }
  if (const auto* value = props.get(LoomKey::ContentOffset);
      value != nullptr && value->isObject()) {
    if (const auto* x = value->get("x"); x != nullptr && x->isNumber()) {
      offset.x = static_cast<float>(x->asDouble());
    }
    if (const auto* y = value->get("y"); y != nullptr && y->isNumber()) {
      offset.y = static_cast<float>(y->asDouble());
    }
  }
  return offset;
}

DirectScrollOffset liveScrollOffsetOf(
    const LoomRenderer::NativeOperations& operations,
    SurfaceId surfaceId,
    Tag tag,
    const LoomProps& props) {
  if (operations.getScrollOffset) {
    const auto offset = operations.getScrollOffset(surfaceId, tag);
    return {offset.first, offset.second};
  }
  return scrollOffsetOf(props);
}

struct DirectTransform {
  float a{1};
  float b{0};
  float c{0};
  float d{1};
  float tx{0};
  float ty{0};

  std::pair<float, float> apply(float x, float y) const {
    return {a * x + c * y + tx, b * x + d * y + ty};
  }

  std::pair<float, float> inverse(float x, float y) const {
    const auto determinant = a * d - b * c;
    if (std::abs(determinant) < 0.000001f) {
      return {x, y};
    }
    const auto localX = x - tx;
    const auto localY = y - ty;
    return {
        (d * localX - c * localY) / determinant,
        (-b * localX + a * localY) / determinant};
  }
};

DirectTransform multiplyTransform(
    const DirectTransform& left,
    const DirectTransform& right) {
  return DirectTransform{
      left.a * right.a + left.c * right.b,
      left.b * right.a + left.d * right.b,
      left.a * right.c + left.c * right.d,
      left.b * right.c + left.d * right.d,
      left.a * right.tx + left.c * right.ty + left.tx,
      left.b * right.tx + left.d * right.ty + left.ty};
}

float angleRadians(const LoomValue& value) {
  if (value.isNumber()) {
    return static_cast<float>(value.asDouble());
  }
  if (!value.isString()) {
    return 0;
  }
  const auto& string = value.getString();
  char* end = nullptr;
  const auto angle = std::strtof(string.c_str(), &end);
  if (end == string.c_str()) {
    return 0;
  }
  const bool degrees =
      string.size() >= 3 && string.compare(string.size() - 3, 3, "deg") == 0;
  return degrees ? angle * static_cast<float>(3.14159265358979323846 / 180.0) : angle;
}

/** One 2D step from an op of the parsed form (a percent translate has no fixed length: skipped). */
DirectTransform transformStep(const LoomTransform& transform, const LoomTransform::Operation& op) {
  using Op = LoomTransform::Op;
  DirectTransform next;
  const auto value = static_cast<float>(op.value);
  switch (op.op) {
    case Op::TranslateX:
      if (op.unit != LoomTransform::Unit::Percent) {
        next.tx = value;
      }
      break;
    case Op::TranslateY:
      if (op.unit != LoomTransform::Unit::Percent) {
        next.ty = value;
      }
      break;
    case Op::Scale:
      next.a = next.d = value;
      break;
    case Op::ScaleX:
      next.a = value;
      break;
    case Op::ScaleY:
      next.d = value;
      break;
    case Op::Rotate:
    case Op::RotateZ: {
      const auto angle = static_cast<float>(LoomTransform::radians(op));
      next.a = next.d = std::cos(angle);
      next.b = std::sin(angle);
      next.c = -next.b;
      break;
    }
    case Op::SkewX:
      next.c = std::tan(static_cast<float>(LoomTransform::radians(op)));
      break;
    case Op::SkewY:
      next.b = std::tan(static_cast<float>(LoomTransform::radians(op)));
      break;
    case Op::Matrix: {
      // React Native supplies a 4x4 column-major matrix. The direct renderer is 2D today, so
      // preserve its affine projection.
      const auto& m = transform.matrices[op.matrix];
      next.a = static_cast<float>(m[0]);
      next.b = static_cast<float>(m[1]);
      next.c = static_cast<float>(m[4]);
      next.d = static_cast<float>(m[5]);
      next.tx = static_cast<float>(m[12]);
      next.ty = static_cast<float>(m[13]);
      break;
    }
    default:
      break;
  }
  return next;
}

DirectTransform transformOf(const LoomProps& props) {
  const auto* transformProp = props.get(LoomKey::Transform);
  if (transformProp == nullptr) {
    return {};
  }
  DirectTransform result;
  if (const auto* parsed = transformProp->transform()) {
    for (const auto& op : parsed->operations) {
      result = multiplyTransform(result, transformStep(*parsed, op));
    }
    return result;
  }
  // A form the parsed transform does not hold (a 6-value matrix, an unknown op).
  const auto* array = transformProp->array();
  if (array == nullptr) {
    return {};
  }
  for (const auto& operation : array->items) {
    if (!operation.isObject()) {
      continue;
    }
    DirectTransform next;
    if (const auto* value = operation.get("translateX"); value != nullptr && value->isNumber()) {
      next.tx = static_cast<float>(value->asDouble());
    }
    if (const auto* value = operation.get("translateY"); value != nullptr && value->isNumber()) {
      next.ty = static_cast<float>(value->asDouble());
    }
    if (const auto* value = operation.get("scale"); value != nullptr && value->isNumber()) {
      next.a = next.d = static_cast<float>(value->asDouble());
    }
    if (const auto* value = operation.get("scaleX"); value != nullptr && value->isNumber()) {
      next.a = static_cast<float>(value->asDouble());
    }
    if (const auto* value = operation.get("scaleY"); value != nullptr && value->isNumber()) {
      next.d = static_cast<float>(value->asDouble());
    }
    for (const auto* name : {"rotate", "rotateZ"}) {
      if (const auto* value = operation.get(name); value != nullptr) {
        const auto angle = angleRadians(*value);
        next.a = next.d = std::cos(angle);
        next.b = std::sin(angle);
        next.c = -next.b;
      }
    }
    if (const auto* value = operation.get("skewX"); value != nullptr) {
      next.c = std::tan(angleRadians(*value));
    }
    if (const auto* value = operation.get("skewY"); value != nullptr) {
      next.b = std::tan(angleRadians(*value));
    }
    if (const auto* value = operation.get("matrix"); value != nullptr && value->isArray()) {
      const auto& m = value->array()->items;
      if (m.size() == 6) {
        next.a = static_cast<float>(m[0].asDouble());
        next.b = static_cast<float>(m[1].asDouble());
        next.c = static_cast<float>(m[2].asDouble());
        next.d = static_cast<float>(m[3].asDouble());
        next.tx = static_cast<float>(m[4].asDouble());
        next.ty = static_cast<float>(m[5].asDouble());
      } else if (m.size() >= 16) {
        next.a = static_cast<float>(m[0].asDouble());
        next.b = static_cast<float>(m[1].asDouble());
        next.c = static_cast<float>(m[4].asDouble());
        next.d = static_cast<float>(m[5].asDouble());
        next.tx = static_cast<float>(m[12].asDouble());
        next.ty = static_cast<float>(m[13].asDouble());
      }
    }
    result = multiplyTransform(result, next);
  }
  return result;
}

bool matrixIsNotAffine(const std::vector<double>& m) {
  // The Loom renderer supports the affine 2D projection only. Any non-affine/perspective entries
  // require the platform transform model.
  for (const auto index : {3, 7, 11, 14, 15}) {
    if ((index == 15 && m[index] != 1.0) || (index != 15 && m[index] != 0.0)) {
      return true;
    }
  }
  return false;
}

bool hasUnsupportedTransform(const LoomProps& props) {
  const auto* transformProp = props.get(LoomKey::Transform);
  if (transformProp == nullptr) {
    return false;
  }
  if (const auto* parsed = transformProp->transform()) {
    using Op = LoomTransform::Op;
    for (const auto& op : parsed->operations) {
      if (op.op == Op::Perspective || op.op == Op::RotateX || op.op == Op::RotateY ||
          (op.op == Op::Matrix && matrixIsNotAffine(parsed->matrices[op.matrix]))) {
        return true;
      }
    }
    return false;
  }
  const auto* array = transformProp->array();
  if (array == nullptr) {
    return false;
  }
  for (const auto& operation : array->items) {
    if (!operation.isObject()) {
      continue;
    }
    for (const auto* name : {"perspective", "rotateX", "rotateY", "translateZ", "scaleZ"}) {
      if (operation.get(name) != nullptr) {
        return true;
      }
    }
    const auto* matrix = operation.get("matrix");
    if (matrix != nullptr && matrix->isArray() && matrix->array()->items.size() >= 16) {
      std::vector<double> m;
      for (const auto& element : matrix->array()->items) {
        m.push_back(element.isNumber() ? element.asDouble() : (m.size() == 15 ? 1.0 : 0.0));
      }
      if (matrixIsNotAffine(m)) {
        return true;
      }
    }
  }
  return false;
}

float transformOriginPart(
    const LoomValue& value,
    float size,
    bool horizontal) {
  if (value.isNumber()) {
    return static_cast<float>(value.asDouble());
  }
  if (!value.isString()) {
    return size * 0.5f;
  }
  const auto& text = value.getString();
  if (text == "center") {
    return size * 0.5f;
  }
  if (text == "left" || text == "top") {
    return 0;
  }
  if (text == "right" || text == "bottom") {
    return size;
  }
  try {
    const auto percent = text.size() > 1 && text.back() == '%';
    const auto number = std::stof(text);
    return percent ? size * number / 100.0f : number;
  } catch (const std::exception&) {
    return horizontal ? size * 0.5f : size * 0.5f;
  }
}

DirectTransform
transformAroundOrigin(const LoomProps& props, float width, float height) {
  const auto* origin = props.get(LoomKey::TransformOrigin);
  if (origin == nullptr || !origin->isArray() || origin->array()->items.empty()) {
    return transformOf(props);
  }
  const auto& parts = origin->array()->items;
  const auto x = transformOriginPart(parts[0], width, true);
  const auto y = parts.size() > 1 ? transformOriginPart(parts[1], height, false) : height * 0.5f;
  const auto toOrigin = DirectTransform{1, 0, 0, 1, x, y};
  const auto fromOrigin = DirectTransform{1, 0, 0, 1, -x, -y};
  return multiplyTransform(
      toOrigin, multiplyTransform(transformOf(props), fromOrigin));
}

float hitSlopValue(const LoomProps& props, const char* key) {
  const auto* hitSlop = props.get(LoomKey::HitSlop);
  if (hitSlop == nullptr) {
    return 0;
  }
  if (hitSlop->isNumber()) {
    return static_cast<float>(hitSlop->asDouble());
  }
  if (hitSlop->isObject()) {
    const auto* value = hitSlop->get(key);
    return value != nullptr && value->isNumber()
        ? static_cast<float>(value->asDouble())
        : 0;
  }
  return 0;
}

int zIndexOf(const LoomProps& props) {
  const auto* value = props.get(LoomKey::ZIndex);
  return value != nullptr && value->isNumber() ? value->asInt() : 0;
}
} // namespace

std::pair<float, float> LoomRenderer::scrollOffset(Tag tag) const {
  const auto* node = find(tag);
  if (node == nullptr) {
    return {0, 0};
  }
  const auto offset =
      liveScrollOffsetOf(operations_, surfaceId_, tag, node->props);
  return {offset.x, offset.y};
}

std::pair<float, float> LoomRenderer::scrollContentSize(Tag tag) const {
  const auto* node = find(tag);
  if (node == nullptr || node->yogaNode == nullptr) {
    return {0, 0};
  }
  const auto border = borderWidths(tag);
  const float ownWidth = std::max(
      0.0f,
      YGNodeLayoutGetWidth(node->yogaNode) -
          static_cast<float>(border[0] + border[2]));
  const float ownHeight = std::max(
      0.0f,
      YGNodeLayoutGetHeight(node->yogaNode) -
          static_cast<float>(border[1] + border[3]));
  float minX = 0;
  float minY = 0;
  float maxX = ownWidth;
  float maxY = ownHeight;
  std::function<void(Tag)> visit = [&](Tag parentTag) {
    for (const auto childTag : childrenOf(parentTag)) {
      Metrics childMetrics;
      if (metricsRelativeTo(childTag, tag, childMetrics, false, false)) {
        minX = std::min(minX, childMetrics.x);
        minY = std::min(minY, childMetrics.y);
        maxX = std::max(maxX, childMetrics.x + childMetrics.width);
        maxY = std::max(maxY, childMetrics.y + childMetrics.height);
      }
      visit(childTag);
    }
  };
  visit(tag);
  return {std::max(ownWidth, maxX - minX), std::max(ownHeight, maxY - minY)};
}

bool LoomRenderer::inlineAttachmentFrame(
    const Node& node,
    float& left,
    float& top,
    float& width,
    float& height) const {
  if (!node.inlineAttachment || node.attachmentParagraph == 0) {
    return false;
  }
  const auto* paragraph = find(node.attachmentParagraph);
  if (paragraph == nullptr || !paragraph->text ||
      paragraph->yogaNode == nullptr) {
    return false;
  }
  const auto frames = paragraph->text->latestAttachments();
  if (frames == nullptr || node.attachmentFragmentIndex >= frames->size()) {
    return false;
  }
  const auto& frame = (*frames)[node.attachmentFragmentIndex];
  const auto edge = [&](YGEdge yogaEdge) {
    return YGNodeLayoutGetBorder(paragraph->yogaNode, yogaEdge) +
        YGNodeLayoutGetPadding(paragraph->yogaNode, yogaEdge);
  };
  // The platform reports the placeholder in the paragraph's content box; this frame is relative to its border box,
  // matching what Yoga reports for a normal child.
  left = edge(YGEdgeLeft) + frame.x;
  top = edge(YGEdgeTop) + frame.y;
  width = frame.width;
  height = frame.height;
  return true;
}

Tag LoomRenderer::findNodeAtPoint(Tag tag, float x, float y) const {
  const auto* node = find(tag);
  // A view-less node has no frame to be hit in; its text is part of the
  // paragraph that owns it.
  if (node == nullptr || node->yogaNode == nullptr || node->displayNone) {
    return 0;
  }

  const auto pointerEvents = pointerEventsOf(node->props);
  if (pointerEvents == kPointerEventsNone) {
    return 0;
  }
  if (hasUnsupportedTransform(node->props)) {
    if (operations_.reportUnsupportedTransform) {
      operations_.reportUnsupportedTransform(surfaceId_, node->tag);
    }
    return 0;
  }
  const bool canBeTarget = (pointerEvents == kPointerEventsAuto ||
                            pointerEvents == kPointerEventsBoxOnly) &&
      !node->hostOwned;
  const bool canChildrenBeTarget = pointerEvents == kPointerEventsAuto ||
      pointerEvents == kPointerEventsBoxNone;

  // Convert the point into this node's local coordinate space before testing
  // bounds or descending. This handles translation, scale, and rotation using
  // the same matrix that measurement uses.
  const auto localPoint = transformAroundOrigin(
                              node->props,
                              YGNodeLayoutGetWidth(node->yogaNode),
                              YGNodeLayoutGetHeight(node->yogaNode))
                              .inverse(x, y);
  x = localPoint.first;
  y = localPoint.second;

  auto width = YGNodeLayoutGetWidth(node->yogaNode);
  auto height = YGNodeLayoutGetHeight(node->yogaNode);
  float attachmentLeft = 0;
  float attachmentTop = 0;
  inlineAttachmentFrame(*node, attachmentLeft, attachmentTop, width, height);
  const auto leftSlop = hitSlopValue(node->props, "left");
  const auto rightSlop = hitSlopValue(node->props, "right");
  const auto topSlop = hitSlopValue(node->props, "top");
  const auto bottomSlop = hitSlopValue(node->props, "bottom");
  const bool inside = x >= -leftSlop && y >= -topSlop &&
      x < width + rightSlop && y < height + bottomSlop;
  const bool insideBounds = x >= 0 && y >= 0 && x < width && y < height;

  const auto& overflow = node->props.stringAt(LoomKey::Overflow);
  if ((overflow == "hidden" || overflow == "scroll") && !insideBounds) {
    return 0;
  }

  if (!canChildrenBeTarget) {
    // `box-only` never delegates to descendants, even when overflow is
    // visible. It may target itself only inside its own hit rectangle.
    return inside && canBeTarget ? node->tag : 0;
  }

  // Back to front: higher zIndex wins, then later sibling order wins.
  std::vector<Tag> hitChildren = node->children;
  std::stable_sort(
      hitChildren.begin(), hitChildren.end(), [this](Tag left, Tag right) {
        const auto* leftNode = find(left);
        const auto* rightNode = find(right);
        return leftNode != nullptr && rightNode != nullptr &&
            zIndexOf(leftNode->props) < zIndexOf(rightNode->props);
      });
  const auto scroll =
      liveScrollOffsetOf(operations_, surfaceId_, node->tag, node->props);
  for (auto it = hitChildren.rbegin(); it != hitChildren.rend(); ++it) {
    const auto* child = find(*it);
    if (child == nullptr || child->yogaNode == nullptr) {
      continue;
    }
    // An inline view is hit where the text layout put it, not where Yoga would.
    float childLeft = YGNodeLayoutGetLeft(child->yogaNode);
    float childTop = YGNodeLayoutGetTop(child->yogaNode);
    float childWidth = 0;
    float childHeight = 0;
    inlineAttachmentFrame(*child, childLeft, childTop, childWidth, childHeight);
    const auto hit = findNodeAtPoint(
        child->tag,
        x - childLeft + scroll.x,
        y - childTop + scroll.y);
    if (hit != 0) {
      return hit;
    }
  }

  return inside && canBeTarget ? node->tag : 0;
}

unsigned LoomRenderer::compareDocumentPosition(Tag tag, Tag otherTag)
    const {
  constexpr unsigned disconnected = 0x01;
  constexpr unsigned preceding = 0x02;
  constexpr unsigned following = 0x04;
  constexpr unsigned contains = 0x08;
  constexpr unsigned containedBy = 0x10;

  if (!exists(tag) || !exists(otherTag)) {
    return disconnected;
  }
  if (tag == otherTag) {
    return 0;
  }
  if (!isConnected(tag) || !isConnected(otherTag)) {
    return disconnected;
  }
  if (tag == rootTag_) {
    // `tag` is the surface root, so everything else in it is contained by it.
    return containedBy | following;
  }
  if (otherTag == rootTag_) {
    return contains | preceding;
  }

  // Raw-text leaves have identity and a parent edge but no Yoga Node. Build
  // paths through the shared parent/child graph so DOM ordering works for
  // both ordinary nodes and paragraph-owned raw text.
  auto ancestryOf = [this](Tag start) {
    std::vector<size_t> chain;
    auto current = start;
    while (current != rootTag_) {
      const auto parentTag = parentOfAny(current);
      const auto* parent = find(parentTag);
      if (parent == nullptr) {
        break;
      }
      const auto position = std::find(
          parent->children.begin(), parent->children.end(), current);
      chain.push_back(
          position == parent->children.end()
              ? parent->children.size()
              : static_cast<size_t>(position - parent->children.begin()));
      current = parentTag;
    }
    std::reverse(chain.begin(), chain.end());
    return chain;
  };

  const auto ancestors = ancestryOf(tag);
  const auto otherAncestors = ancestryOf(otherTag);
  size_t index = 0;
  while (index < ancestors.size() && index < otherAncestors.size() &&
         ancestors[index] == otherAncestors[index]) {
    index += 1;
  }

  if (index == ancestors.size()) {
    return containedBy | following;
  }
  if (index == otherAncestors.size()) {
    return contains | preceding;
  }
  return ancestors[index] > otherAncestors[index] ? preceding : following;
}

bool LoomRenderer::metricsRelativeTo(
    Tag tag,
    Tag ancestorTag,
    Metrics& out,
    bool includeTransform,
    bool includeScroll) const {
  const auto* node = find(tag);
  // A view-less node (a span, a raw run, a paragraph's non-text child) has no
  // frame of its own, exactly as it has no layout metrics in the shadow tree.
  if (node == nullptr || node->yogaNode == nullptr) {
    return false;
  }

  auto ownWidth = YGNodeLayoutGetWidth(node->yogaNode);
  auto ownHeight = YGNodeLayoutGetHeight(node->yogaNode);
  {
    float frameLeft = 0;
    float frameTop = 0;
    inlineAttachmentFrame(*node, frameLeft, frameTop, ownWidth, ownHeight);
  }
  DirectTransform accumulated;

  // Every ancestor's live scroll offset, read together. Each separate read of
  // live view state makes a JavaScript thread wait for the UI thread, and
  // Pressability measures on every press-in.
  std::vector<std::pair<float, float>> liveScrolls;
  size_t nextScroll = 0;
  if (includeScroll && operations_.readLive) {
    std::vector<Tag> scrollTags;
    for (const auto* current = node; current != nullptr;) {
      if (ancestorTag != 0 && current->tag == ancestorTag) {
        break;
      }
      if (current->parent == 0) {
        break;
      }
      const auto* parent = find(current->parent);
      if (parent == nullptr) {
        break;
      }
      scrollTags.push_back(parent->tag);
      current = parent;
    }
    if (!scrollTags.empty()) {
      liveScrolls = liveScrollOffsets(scrollTags);
    }
  }

  // Build one local-to-ancestor matrix. In particular, zero means “surface
  // root”, not “stop after the first parent”. The old implementation did the
  // latter, which made nested measureInWindow/bounding-rect calls wrong.
  for (const auto* current = node; current != nullptr;) {
    if (ancestorTag != 0 && current->tag == ancestorTag) {
      break;
    }
    if (current->yogaNode != nullptr) {
      auto width = YGNodeLayoutGetWidth(current->yogaNode);
      auto height = YGNodeLayoutGetHeight(current->yogaNode);
      auto left = YGNodeLayoutGetLeft(current->yogaNode);
      auto top = YGNodeLayoutGetTop(current->yogaNode);
      inlineAttachmentFrame(*current, left, top, width, height);
      DirectTransform local{
          1,
          0,
          0,
          1,
          left,
          top};
      if (includeTransform && hasUnsupportedTransform(current->props)) {
        if (operations_.reportUnsupportedTransform) {
          operations_.reportUnsupportedTransform(surfaceId_, current->tag);
        }
        return false;
      }
      if (includeTransform) {
        local = multiplyTransform(
            local, transformAroundOrigin(current->props, width, height));
      }
      accumulated = multiplyTransform(local, accumulated);
    }

    if (current->parent == 0) {
      if (ancestorTag != 0) {
        return false;
      }
      break;
    }
    const auto* parent = find(current->parent);
    if (parent == nullptr) {
      return false;
    }
    // Fabric's getRelativeLayoutMetrics moves a descendant by each ancestor's
    // `getContentOriginOffset(true)` whenever it includes transforms. A component
    // whose ShadowNode overrides it places its content natively away from its
    // layout origin (react-native-screens' screen sits below the native header on
    // iOS, by the height its view reports in state), so a measurement taken from
    // the layout alone has to add it too. A ScrollView's is its scroll position,
    // which `includeScroll` reads from the live view.
    if (includeTransform && !isScrollViewName(parent->componentName)) {
      if (const auto* compat = parent->compatNode(); compat != nullptr) {
        if (const auto* layoutable =
                dynamic_cast<const LayoutableShadowNode*>(&compat->shadowNode())) {
          const auto origin = layoutable->getContentOriginOffset(true);
          if (origin.x != 0 || origin.y != 0) {
            accumulated = multiplyTransform(
                DirectTransform{
                    1,
                    0,
                    0,
                    1,
                    static_cast<float>(origin.x),
                    static_cast<float>(origin.y)},
                accumulated);
          }
        }
      }
    }
    if (includeScroll) {
      const auto scroll = nextScroll < liveScrolls.size()
          ? DirectScrollOffset{liveScrolls[nextScroll].first,
                               liveScrolls[nextScroll].second}
          : liveScrollOffsetOf(
                operations_, surfaceId_, parent->tag, parent->props);
      nextScroll += 1;
#if LOOM_PROFILE
      std::fprintf(
          stderr,
          "LoomScrollMetric target=%d node=%d parent=%d liveOffsetDip=%.3f,%.3f\n",
          static_cast<int>(tag),
          static_cast<int>(current->tag),
          static_cast<int>(parent->tag),
          scroll.x,
          scroll.y);
#endif
      accumulated = multiplyTransform(
          DirectTransform{1, 0, 0, 1, -scroll.x, -scroll.y}, accumulated);
    }
    current = parent;
  }

  const auto p0 = accumulated.apply(0, 0);
  const auto p1 = accumulated.apply(ownWidth, 0);
  const auto p2 = accumulated.apply(0, ownHeight);
  const auto p3 = accumulated.apply(ownWidth, ownHeight);
  out.x = std::min({p0.first, p1.first, p2.first, p3.first});
  out.y = std::min({p0.second, p1.second, p2.second, p3.second});
  out.width = std::max({p0.first, p1.first, p2.first, p3.first}) - out.x;
  out.height = std::max({p0.second, p1.second, p2.second, p3.second}) - out.y;
  return true;
}

namespace {
/**
 * Host views that put their children somewhere other than Yoga's layout says: react-native-screens'
 * header items (positioned by the native toolbar), a Modal's content (its own window), a pager's
 * pages and a drawer's panes. A measure inside one of them has to read where the view really is.
 */
bool positionsChildrenNatively(const std::string& name) {
  return name.rfind("RNSScreenStackHeader", 0) == 0 || name.find("Modal") != std::string::npos ||
      name.find("Pager") != std::string::npos || name.find("DrawerLayout") != std::string::npos;
}
} // namespace

bool LoomRenderer::hasNativelyPositionedAncestor(Tag tag) const {
  const auto* node = find(tag);
  // The view itself counts: a header item is the subview, not only what is inside it.
  if (node != nullptr && positionsChildrenNatively(node->componentName.str())) {
    return true;
  }
  while (node != nullptr && node->parent != 0) {
    const auto* parent = find(node->parent);
    if (parent == nullptr) {
      return true; // an unknown ancestor: stay on the live read
    }
    if (isScrollViewName(parent->componentName) || positionsChildrenNatively(parent->componentName.str())) {
      return true;
    }
    node = parent;
  }
  return false;
}

thread_local LoomRenderer::LiveReadScope* LoomRenderer::activeLiveReads_ =
    nullptr;

LoomRenderer::LiveReadScope::LiveReadScope(
    const LoomRenderer& renderer,
    Tag tag,
    bool withLocation,
    const std::function<bool(Tag)>* isMounted,
    std::shared_lock<std::shared_mutex>* computeGate,
    bool scrollContainersOnly)
    : renderer_(&renderer), previous_(activeLiveReads_) {
  if (renderer.operations_.readLive) {
    std::vector<Tag> scrollTags;
    for (const auto* node = renderer.find(tag); node != nullptr;) {
      if (node->parent == 0) {
        break;
      }
      const auto* parent = renderer.find(node->parent);
      if (parent == nullptr) {
        break;
      }
      if (!scrollContainersOnly || renderer.isScrollViewName(parent->componentName)) {
        scrollTags.push_back(parent->tag);
      } else {
        unmounted_.insert(parent->tag); // no offset of its own: zero, nothing to ask
      }
      node = parent;
    }
    if (scrollContainersOnly && withLocation) {
      withLocation = false;
      layoutLocationTag_ = tag;
    }
    if (isMounted != nullptr) {
      std::vector<Tag> mounted;
      for (const Tag scrollTag : scrollTags) {
        if ((*isMounted)(scrollTag)) {
          mounted.push_back(scrollTag);
        } else {
          unmounted_.insert(scrollTag);
        }
      }
      scrollTags = std::move(mounted);
      if (withLocation && !(*isMounted)(tag)) {
        withLocation = false;
        unmountedLocationTag_ = tag;
      }
    }
    if (withLocation) {
      locationTag_ = tag;
    }
    if (!scrollTags.empty() || withLocation) {
      // The UI thread can be waiting for the compute lock (a job that computes in its own apply),
      // so it is not held while this thread waits for the UI thread.
      const bool relock = computeGate != nullptr && computeGate->owns_lock();
      if (relock) {
        computeGate->unlock();
      }
      auto reads = renderer.operations_.readLive(
          renderer.surfaceId_, scrollTags, locationTag_);
      if (relock) {
        computeGate->lock();
      }
      for (size_t index = 0;
           index < scrollTags.size() && index < reads.scrollOffsets.size();
           ++index) {
        scroll_[scrollTags[index]] = reads.scrollOffsets[index];
      }
      location_ = reads.location;
    }
  }
  activeLiveReads_ = this;
}

LoomRenderer::LiveReadScope::~LiveReadScope() {
  activeLiveReads_ = previous_;
}

std::vector<std::pair<float, float>> LoomRenderer::liveScrollOffsets(
    const std::vector<Tag>& tags) const {
  auto* scope = activeLiveReads_ != nullptr && activeLiveReads_->renderer_ == this
      ? activeLiveReads_
      : nullptr;
  std::vector<std::pair<float, float>> offsets(tags.size(), {0, 0});
  std::vector<Tag> missing;
  std::vector<size_t> missingIndex;
  for (size_t index = 0; index < tags.size(); ++index) {
    if (scope != nullptr) {
      const auto known = scope->scroll_.find(tags[index]);
      if (known != scope->scroll_.end()) {
        offsets[index] = known->second;
        continue;
      }
      if (scope->unmounted_.count(tags[index]) != 0) {
        continue; // no native view yet: offset zero, nothing to ask
      }
    }
    missing.push_back(tags[index]);
    missingIndex.push_back(index);
  }
  if (!missing.empty()) {
    const auto reads = operations_.readLive(surfaceId_, missing, 0);
    for (size_t index = 0;
         index < missing.size() && index < reads.scrollOffsets.size();
         ++index) {
      offsets[missingIndex[index]] = reads.scrollOffsets[index];
      if (scope != nullptr) {
        scope->scroll_[missing[index]] = reads.scrollOffsets[index];
      }
    }
  }
  return offsets;
}

std::optional<std::pair<float, float>> LoomRenderer::viewLocationInSurface(
    Tag tag) const {
  if (activeLiveReads_ != nullptr && activeLiveReads_->renderer_ == this &&
      activeLiveReads_->locationTag_ == tag) {
    return activeLiveReads_->location_;
  }
  if (activeLiveReads_ != nullptr && activeLiveReads_->renderer_ == this &&
      (activeLiveReads_->unmountedLocationTag_ == tag ||
       activeLiveReads_->layoutLocationTag_ == tag)) {
    return std::nullopt; // not mounted, or the layout gives the position
  }
  if (!operations_.getViewLocationInSurface) {
    return std::nullopt;
  }
  return operations_.getViewLocationInSurface(surfaceId_, tag);
}


} // namespace facebook::react
#endif // LOOM_RENDERER
