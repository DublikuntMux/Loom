/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#pragma once

#include <atomic>
#include <memory>

#include <limits>
#include <react/renderer/attributedstring/conversions.h>
#include <react/renderer/componentregistry/componentNameByReactViewName.h>
#include <react/renderer/components/text/BaseTextProps.h>
#include <react/renderer/components/text/ParagraphProps.h>
#include <react/renderer/components/text/TextProps.h>
#include <react/renderer/core/LayoutConstraints.h>
#include <react/renderer/core/PropsParserContext.h>
#include <react/renderer/core/RawProps.h>
#include <react/renderer/core/RawPropsParser.h>
#include <react/renderer/textlayoutmanager/TextLayoutManager.h>
#include <react/renderer/loom/text/LoomTextServices.h>
#include <react/utils/ContextContainer.h>

namespace facebook::react {

/**
 * `LoomTextServices` for a host that has React Native's `TextLayoutManager`
 * (any of `textlayoutmanager/platform/{ios,android,cxx}`) and nothing else.
 *
 *   - `measureText` is `TextLayoutManager::measure`, with the point scale
 *     factor the host last gave `setPointScaleFactor`.
 *   - `parseTextAttributes` is React Native's own props classes: a Paragraph's
 *     props are parsed as `ParagraphProps`, a nested Text's as `TextProps`
 *     (`BaseTextProps` converts the raw props into `TextAttributes`), applied
 *     on top of the inherited attributes. This is exactly what the shadow-tree
 *     path builds, because the React name goes through the same
 *     `componentNameByReactViewName` the component registry uses. Raw text and
 *     every other component carry no attributes of their own.
 *   - No prepared layout.
 *   - Off-UI measurement is a constructor option: `TextLayoutManager::measure`
 *     is safe on any thread for the iOS and cxx implementations, which
 *     synchronize their caches; an Android-style manager that calls into the
 *     UI runtime is not.
 *
 * This header pulls in the text component and text layout modules, so it is
 * included by hosts, never by the core.
 */
class LoomTextLayoutManagerServices : public LoomTextServices {
 public:
  LoomTextLayoutManagerServices(
      std::shared_ptr<const ContextContainer> contextContainer,
      std::shared_ptr<const TextLayoutManager> layoutManager,
      bool measurableOnWorker)
      : contextContainer_(std::move(contextContainer)),
        layoutManager_(std::move(layoutManager)),
        measurableOnWorker_(measurableOnWorker) {}

  /** Call with the value given to `LoomBinding::setPointScaleFactor`. */
  void setPointScaleFactor(float pointScaleFactor) {
    pointScaleFactor_.store(pointScaleFactor, std::memory_order_relaxed);
  }

  std::optional<Size> measureText(
      SurfaceId surfaceId,
      const AttributedString& attributedString,
      const ParagraphAttributes& paragraphAttributes,
      const Size& minimumSize,
      const Size& maximumSize) override {
    TextLayoutContext layoutContext;
    layoutContext.surfaceId = surfaceId;
    layoutContext.pointScaleFactor =
        pointScaleFactor_.load(std::memory_order_relaxed);
    LayoutConstraints constraints;
    constraints.minimumSize = minimumSize;
    constraints.maximumSize = maximumSize;
    return layoutManager_
        ->measure(
            AttributedStringBox{attributedString},
            paragraphAttributes,
            layoutContext,
            constraints)
        .size;
  }

  std::optional<Size> measureTextWithAttachments(
      SurfaceId surfaceId,
      const AttributedString& attributedString,
      const ParagraphAttributes& paragraphAttributes,
      const Size& minimumSize,
      const Size& maximumSize,
      LoomTextAttachments& outAttachments) override {
    TextLayoutContext layoutContext;
    layoutContext.surfaceId = surfaceId;
    layoutContext.pointScaleFactor =
        pointScaleFactor_.load(std::memory_order_relaxed);
    LayoutConstraints constraints;
    constraints.minimumSize = minimumSize;
    constraints.maximumSize = maximumSize;
    auto measurement = layoutManager_->measure(
        AttributedStringBox{attributedString},
        paragraphAttributes,
        layoutContext,
        constraints);
    outAttachments = loomAttachmentsFrom(measurement.attachments);
    return measurement.size;
  }

  /**
   * The platform layout's attachment frames in the core's form. Shared by the hosts' measurement paths; here
   * rather than in the core because it needs RN's text layout types.
   */
  static LoomTextAttachments loomAttachmentsFrom(
      const TextMeasurement::Attachments& attachments) {
    if (attachments.empty()) {
      return nullptr;
    }
    auto result = std::make_shared<std::vector<LoomTextAttachment>>();
    result->reserve(attachments.size());
    for (const auto& attachment : attachments) {
      // RN's `Float` is double on iOS; the core's frame is float.
      result->push_back(LoomTextAttachment{
          .x = static_cast<float>(attachment.frame.origin.x),
          .y = static_cast<float>(attachment.frame.origin.y),
          .width = static_cast<float>(attachment.frame.size.width),
          .height = static_cast<float>(attachment.frame.size.height),
          .clipped = attachment.isClipped});
    }
    return result;
  }

  bool canMeasureOnWorker() override {
    return measurableOnWorker_;
  }

  TextAttributes parseTextAttributes(
      SurfaceId surfaceId,
      const std::string& componentName,
      const LoomProps& props,
      const TextAttributes& inherited,
      ParagraphAttributes& outParagraphAttributes) override {
    auto attributes = inherited;
    const auto unifiedName = componentNameByReactViewName(componentName);
    const bool textInput = unifiedName == "TextInput" || unifiedName == "AndroidTextInput";
    if (unifiedName != "Paragraph" && unifiedName != "Text" && !textInput) {
      return attributes;
    }
    PropsParserContext context{surfaceId, *contextContainer_};
    // React Native's text props parser reads `RawProps`: the text boundary converts once per
    // changed text node (the result is cached by props generation, see `ParsedTextAttributes`).
    RawProps rawProps{props.toDynamic()};
    if (textInput) {
      // A TextInput's text is styled by its own props, on top of the defaults rather than inherited
      // ones: `BaseTextInputProps::getEffectiveTextAttributes`, which Fabric measures it with. Without
      // this it was measured in the default font and laid out too short for its own (drawn) font.
      rawProps.parse(parser<ParagraphTextProps>());
      ParagraphTextProps parsed{context, ParagraphTextProps{}, rawProps};
      auto effective = TextAttributes::defaultTextAttributes();
      effective.fontSizeMultiplier = inherited.fontSizeMultiplier;
      effective.apply(parsed.textAttributes);
      // As `getEffectiveTextAttributes`: these apply to the view, not the text.
      effective.backgroundColor = clearColor();
      effective.opacity = 1;
      outParagraphAttributes = parsed.paragraphAttributes;
      return effective;
    }
    if (unifiedName == "Paragraph") {
      rawProps.parse(parser<ParagraphTextProps>());
      ParagraphTextProps parsed{context, ParagraphTextProps{}, rawProps};
      attributes.apply(parsed.textAttributes);
      outParagraphAttributes = parsed.paragraphAttributes;
    } else {
      rawProps.parse(parser<SpanTextProps>());
      SpanTextProps parsed{context, SpanTextProps{}, rawProps};
      attributes.apply(parsed.textAttributes);
    }
    return attributes;
  }

 private:
  /*
   * Only the text part of `TextProps`: the same `BaseTextProps` conversion,
   * without `Props` (nothing here reads it).
   */
  struct SpanTextProps : Props, BaseTextProps {
    SpanTextProps() = default;
    SpanTextProps(
        const PropsParserContext& context,
        const SpanTextProps& sourceProps,
        const RawProps& rawProps)
        : BaseTextProps(context, sourceProps, rawProps) {}
  };

  /*
   * Only the text part of `ParagraphProps`: the same `BaseTextProps` and
   * `ParagraphAttributes` conversions, without the view props, which the text
   * never reads and which were most of the parse.
   */
  struct ParagraphTextProps : Props, BaseTextProps {
    ParagraphAttributes paragraphAttributes;
    ParagraphTextProps() = default;
    ParagraphTextProps(
        const PropsParserContext& context,
        const ParagraphTextProps& sourceProps,
        const RawProps& rawProps)
        : BaseTextProps(context, sourceProps, rawProps),
          paragraphAttributes(convertRawProp(
              context,
              rawProps,
              sourceProps.paragraphAttributes,
              {})) {
      // As `BaseParagraphProps`: these apply to the view, not the text.
      textAttributes.opacity = std::numeric_limits<Float>::quiet_NaN();
      textAttributes.backgroundColor = {};
    }
  };

  template <typename PropsT>
  static const RawPropsParser& parser() {
    struct Prepared {
      RawPropsParser parser;
      Prepared() {
        parser.prepare<PropsT>();
      }
    };
    static const Prepared prepared;
    return prepared.parser;
  }

  std::shared_ptr<const ContextContainer> contextContainer_;
  std::shared_ptr<const TextLayoutManager> layoutManager_;
  const bool measurableOnWorker_;
  std::atomic<float> pointScaleFactor_{1.0f};
};

} // namespace facebook::react
