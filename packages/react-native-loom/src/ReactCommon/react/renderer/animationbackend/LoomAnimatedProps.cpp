/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include "LoomAnimatedProps.h"

#include <folly/Conv.h>
#include <react/renderer/animationbackend/AnimatedPropsSerializer.h>
#include <react/renderer/graphics/Color.h>

namespace facebook::react {

namespace {

// Typed `AnimatedProps.props` (RN's `AnimatedPropsBuilder`) to Loom keys, value for value, in the
// form a JS prop of that name takes. A prop with no direct form here goes through RN's serializer.

LoomValue loomNumber(float value) {
  return LoomValue(static_cast<double>(value));
}

std::string loomPercent(float value) {
  auto text = folly::to<std::string>(value);
  text.push_back('%');
  return text;
}

template <typename Length>
LoomValue loomLength(const Length& length) {
  if (length.isPoints()) {
    return loomNumber(length.value().unwrap());
  }
  if (length.isPercent()) {
    return LoomValue(loomPercent(length.value().unwrap()));
  }
  if (length.isAuto()) {
    return LoomValue("auto");
  }
  return LoomValue();
}

LoomValue loomSizeLength(const yoga::Style::SizeLength& length) {
  if (length.isMaxContent()) {
    return LoomValue("max-content");
  }
  if (length.isFitContent()) {
    return LoomValue("fit-content");
  }
  if (length.isStretch()) {
    return LoomValue("stretch");
  }
  return loomLength(length);
}

LoomValue loomFloatOptional(yoga::FloatOptional value) {
  return value.isUndefined() ? LoomValue() : loomNumber(value.unwrap());
}

LoomValue loomColor(const SharedColor& color) {
  return color ? LoomValue(static_cast<int64_t>(static_cast<int32_t>(*color))) : LoomValue();
}

LoomValue loomValueUnit(const ValueUnit& value) {
  return value.unit == UnitType::Percent ? LoomValue(loomPercent(value.value))
                                         : loomNumber(value.value);
}

/** Null when an op has no exact `LoomTransform` form (translateZ, scaleZ). */
LoomTransform* loomTransformOf(const Transform& transform) {
  auto* result = new LoomTransform();
  using Op = LoomTransform::Op;
  using Unit = LoomTransform::Unit;
  const auto add = [&](Op op, const ValueUnit& value, Unit unit) {
    result->operations.push_back(LoomTransform::Operation{
        op, value.unit == UnitType::Percent ? Unit::Percent : unit, 0, value.value});
  };
  bool exact = true;
  // As RN's serializer (`updateTransformProps`) writes each operation.
  for (const auto& operation : transform.operations) {
    switch (operation.type) {
      case TransformOperationType::Scale:
        if (operation.x == operation.y && operation.x == operation.z) {
          add(Op::Scale, operation.x, Unit::Number);
        } else {
          if (operation.x.value != 1) {
            add(Op::ScaleX, operation.x, Unit::Number);
          }
          if (operation.y.value != 1) {
            add(Op::ScaleY, operation.y, Unit::Number);
          }
          exact = exact && operation.z.value == 1;
        }
        break;
      case TransformOperationType::Translate:
        if (operation.x.value != 0) {
          add(Op::TranslateX, operation.x, Unit::Number);
        }
        if (operation.y.value != 0) {
          add(Op::TranslateY, operation.y, Unit::Number);
        }
        exact = exact && operation.z.value == 0;
        break;
      case TransformOperationType::Rotate: // radians
        if (operation.x.value != 0) {
          add(Op::RotateX, operation.x, Unit::Rad);
        }
        if (operation.y.value != 0) {
          add(Op::RotateY, operation.y, Unit::Rad);
        }
        if (operation.z.value != 0) {
          add(Op::RotateZ, operation.z, Unit::Rad);
        }
        break;
      case TransformOperationType::Skew: // radians
        if (operation.x.value != 0) {
          add(Op::SkewX, operation.x, Unit::Rad);
        }
        if (operation.y.value != 0) {
          add(Op::SkewY, operation.y, Unit::Rad);
        }
        exact = exact && operation.z.value == 0;
        break;
      case TransformOperationType::Perspective:
        add(Op::Perspective, operation.x, Unit::Number);
        break;
      case TransformOperationType::Arbitrary:
        result->operations.push_back(LoomTransform::Operation{
            Op::Matrix, Unit::Number, static_cast<uint16_t>(result->matrices.size()), 0});
        result->matrices.emplace_back(transform.matrix.begin(), transform.matrix.end());
        break;
      case TransformOperationType::Identity:
        break;
    }
  }
  if (!exact) {
    delete result;
    return nullptr;
  }
  return result;
}

template <typename Edges>
void loomEdges(
    LoomProps& out,
    const Edges& edges,
    LoomPropKey left,
    LoomPropKey top,
    LoomPropKey right,
    LoomPropKey bottom,
    LoomPropKey start,
    LoomPropKey end,
    LoomPropKey horizontal,
    LoomPropKey vertical,
    LoomPropKey all) {
  // The edges `cloneProp` (AnimatedProps.h) applies for these props.
  const auto set = [&](const auto& value, LoomPropKey key) {
    if (value.has_value()) {
      out.set(key, loomLength(*value));
    }
  };
  set(edges.left, left);
  set(edges.top, top);
  set(edges.right, right);
  set(edges.bottom, bottom);
  set(edges.start, start);
  set(edges.end, end);
  set(edges.horizontal, horizontal);
  set(edges.vertical, vertical);
  set(edges.all, all);
}

/** False when the prop has no direct form (the caller serializes it). */
bool loomSetAnimatedProp(LoomProps& out, const AnimatedPropBase& prop) {
  switch (prop.propName) {
    case OPACITY:
      out.set(LoomKey::Opacity, loomNumber(get<Float>(prop)));
      return true;
    case TRANSFORM: {
      auto* transform = loomTransformOf(get<Transform>(prop));
      if (transform == nullptr) {
        return false;
      }
      out.set(LoomKey::Transform, LoomValue::adopt(transform));
      return true;
    }
    case BACKGROUND_COLOR:
      out.set(LoomKey::BackgroundColor, loomColor(get<SharedColor>(prop)));
      return true;
    case SHADOW_COLOR:
      out.set(LoomKey::ShadowColor, loomColor(get<SharedColor>(prop)));
      return true;
    case OUTLINE_COLOR:
      out.set(LoomKey::OutlineColor, loomColor(get<SharedColor>(prop)));
      return true;
    case SHADOW_OPACITY:
      out.set(LoomKey::ShadowOpacity, loomNumber(get<Float>(prop)));
      return true;
    case SHADOW_RADIUS:
      out.set(LoomKey::ShadowRadius, loomNumber(get<Float>(prop)));
      return true;
    case OUTLINE_OFFSET:
      out.set(LoomKey::OutlineOffset, loomNumber(get<Float>(prop)));
      return true;
    case OUTLINE_WIDTH:
      out.set(LoomKey::OutlineWidth, loomNumber(get<Float>(prop)));
      return true;
    case SHADOW_OFFSET: {
      const auto& size = get<Size>(prop);
      auto* object = new LoomObject();
      object->items.emplace_back("width", loomNumber(size.width));
      object->items.emplace_back("height", loomNumber(size.height));
      out.set(LoomKey::ShadowOffset, LoomValue::adopt(object));
      return true;
    }
    case BORDER_RADII: {
      const auto& radii = get<CascadedBorderRadii>(prop);
      const auto set = [&](const std::optional<ValueUnit>& value, LoomPropKey key) {
        if (value.has_value()) {
          out.set(key, loomValueUnit(*value));
        }
      };
      set(radii.topRight, LoomKey::BorderTopRightRadius);
      set(radii.topLeft, LoomKey::BorderTopLeftRadius);
      set(radii.bottomRight, LoomKey::BorderBottomRightRadius);
      set(radii.bottomLeft, LoomKey::BorderBottomLeftRadius);
      set(radii.topStart, LoomKey::BorderTopStartRadius);
      set(radii.topEnd, LoomKey::BorderTopEndRadius);
      set(radii.bottomStart, LoomKey::BorderBottomStartRadius);
      set(radii.bottomEnd, LoomKey::BorderBottomEndRadius);
      set(radii.startStart, LoomKey::BorderStartStartRadius);
      set(radii.startEnd, LoomKey::BorderStartEndRadius);
      set(radii.endStart, LoomKey::BorderEndStartRadius);
      set(radii.endEnd, LoomKey::BorderEndEndRadius);
      set(radii.all, LoomKey::BorderRadius);
      return true;
    }
    case BORDER_COLOR: {
      const auto& colors = get<CascadedBorderColors>(prop);
      // As RN's serializer: a null color is not written.
      const auto set = [&](const std::optional<SharedColor>& value, LoomPropKey key) {
        if (value.has_value() && value.value()) {
          out.set(key, loomColor(*value));
        }
      };
      set(colors.left, LoomKey::BorderLeftColor);
      set(colors.top, LoomKey::BorderTopColor);
      set(colors.right, LoomKey::BorderRightColor);
      set(colors.bottom, LoomKey::BorderBottomColor);
      set(colors.start, LoomKey::BorderStartColor);
      set(colors.end, LoomKey::BorderEndColor);
      set(colors.all, LoomKey::BorderColor);
      set(colors.block, LoomKey::BorderBlockColor);
      set(colors.blockStart, LoomKey::BorderBlockStartColor);
      set(colors.blockEnd, LoomKey::BorderBlockEndColor);
      return true;
    }
    // Layout props: RN's serializer drops them (Fabric applies them to the shadow tree through
    // `cloneProp`); Loom lays the view out from them, so they are converted here.
    case WIDTH:
      out.set(LoomKey::Width, loomSizeLength(get<yoga::Style::SizeLength>(prop)));
      return true;
    case HEIGHT:
      out.set(LoomKey::Height, loomSizeLength(get<yoga::Style::SizeLength>(prop)));
      return true;
    case MIN_WIDTH:
      out.set(LoomKey::MinWidth, loomSizeLength(get<yoga::Style::SizeLength>(prop)));
      return true;
    case MIN_HEIGHT:
      out.set(LoomKey::MinHeight, loomSizeLength(get<yoga::Style::SizeLength>(prop)));
      return true;
    case MAX_WIDTH:
      out.set(LoomKey::MaxWidth, loomSizeLength(get<yoga::Style::SizeLength>(prop)));
      return true;
    case MAX_HEIGHT:
      out.set(LoomKey::MaxHeight, loomSizeLength(get<yoga::Style::SizeLength>(prop)));
      return true;
    case FLEX_BASIS:
      out.set(LoomKey::FlexBasis, loomSizeLength(get<yoga::Style::SizeLength>(prop)));
      return true;
    case ROW_GAP:
      out.set(LoomKey::RowGap, loomLength(get<yoga::Style::Length>(prop)));
      return true;
    case COLUMN_GAP:
      out.set(LoomKey::ColumnGap, loomLength(get<yoga::Style::Length>(prop)));
      return true;
    case FLEX:
      out.set(LoomKey::Flex, loomFloatOptional(get<yoga::FloatOptional>(prop)));
      return true;
    case FLEX_GROW:
      out.set(LoomKey::FlexGrow, loomFloatOptional(get<yoga::FloatOptional>(prop)));
      return true;
    case FLEX_SHRINK:
      out.set(LoomKey::FlexShrink, loomFloatOptional(get<yoga::FloatOptional>(prop)));
      return true;
    case ASPECT_RATIO:
      out.set(LoomKey::AspectRatio, loomFloatOptional(get<yoga::FloatOptional>(prop)));
      return true;
    case Z_INDEX: {
      const auto& zIndex = get<std::optional<int>>(prop);
      out.set(LoomKey::ZIndex, zIndex ? LoomValue(*zIndex) : LoomValue());
      return true;
    }
    case MARGIN:
      loomEdges(
          out, get<CascadedRectangleEdges<yoga::StyleLength>>(prop), LoomKey::MarginLeft,
          LoomKey::MarginTop, LoomKey::MarginRight, LoomKey::MarginBottom, LoomKey::MarginStart,
          LoomKey::MarginEnd, LoomKey::MarginHorizontal, LoomKey::MarginVertical, LoomKey::Margin);
      return true;
    case PADDING:
      loomEdges(
          out, get<CascadedRectangleEdges<yoga::StyleLength>>(prop), LoomKey::PaddingLeft,
          LoomKey::PaddingTop, LoomKey::PaddingRight, LoomKey::PaddingBottom, LoomKey::PaddingStart,
          LoomKey::PaddingEnd, LoomKey::PaddingHorizontal, LoomKey::PaddingVertical,
          LoomKey::Padding);
      return true;
    case POSITION:
      loomEdges(
          out, get<CascadedRectangleEdges<yoga::StyleLength>>(prop), LoomKey::Left, LoomKey::Top,
          LoomKey::Right, LoomKey::Bottom, LoomKey::Start, LoomKey::End, LoomKey::InsetInline,
          LoomKey::InsetBlock, LoomKey::Inset);
      return true;
    case BORDER_WIDTH:
      loomEdges(
          out, get<CascadedRectangleEdges<yoga::StyleLength>>(prop), LoomKey::BorderLeftWidth,
          LoomKey::BorderTopWidth, LoomKey::BorderRightWidth, LoomKey::BorderBottomWidth,
          LoomKey::BorderStartWidth, LoomKey::BorderEndWidth, LoomKey::BorderHorizontalWidth,
          LoomKey::BorderVerticalWidth, LoomKey::BorderWidth);
      return true;
    default:
      return false;
  }
}

} // namespace

LoomProps loomPropsFromAnimatedProps(AnimatedProps& animatedProps) {
  auto typed = std::move(animatedProps.loomProps);
  animatedProps.loomProps = LoomProps();
  if (const auto& raw = animatedProps.rawProps) {
    jsi::Runtime* runtime = nullptr;
    if (const auto* value = raw->loomJsiValue(runtime)) {
      auto props = LoomProps::hoisted(*runtime, *value);
      typed.empty() ? void(typed = std::move(props)) : typed.merge(props);
    } else if (const auto* dynamic = raw->getDynamic()) {
      auto props = LoomProps::hoisted(*dynamic);
      typed.empty() ? void(typed = std::move(props)) : typed.merge(props);
    }
    animatedProps.rawProps.reset();
  }
  if (animatedProps.props.empty()) {
    return typed;
  }
  AnimatedProps serialized;
  for (auto& prop : animatedProps.props) {
    if (!loomSetAnimatedProp(typed, *prop)) {
      serialized.props.push_back(std::move(prop));
    }
  }
  animatedProps.props.clear();
  if (!serialized.props.empty()) {
    typed.merge(LoomProps::hoisted(animationbackend::packAnimatedProps(serialized)));
  }
  return typed;
}

} // namespace facebook::react
