/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#pragma once

#include <react/cxxstableapi/FrameworksGuard.h>

#include <React/RendererCore.h>
#include <React/Utils.h>
#include <react/jni/SafeReleaseJniRef.h>
#include <react/renderer/attributedstring/AttributedStringBox.h>
#include <react/renderer/attributedstring/ParagraphAttributes.h>
#include <react/renderer/textlayoutmanager/JPreparedLayout.h>
#include <react/renderer/textlayoutmanager/TextLayoutContext.h>
#include <react/renderer/textlayoutmanager/TextMeasureCache.h>
#include <react/utils/SimpleThreadSafeCache.h>

#include <fbjni/fbjni.h>
#include <memory>
#include <mutex>
#include <optional>
#include <vector>
#include <cstdint>

namespace facebook::react {

class TextLayoutManager;

/** Temporary Loom renderer timing breakdown for prepared Android text. */
struct TextLayoutManagerProfile {
  uint64_t spannableBuildNanos{0};
  uint64_t paintSetupNanos{0};
  uint64_t layoutCreateNanos{0};
  uint64_t isBoringNanos{0};
  uint64_t boringMakeNanos{0};
  uint64_t measurementResultNanos{0};
  int layoutKind{0};
  bool simplePlainTextFastPath{false};
};

/*
 * Cross platform facade for text measurement (e.g. Android-specific
 * TextLayoutManager)
 */
class TextLayoutManager {
 public:
  /*
   * A prepared layout's Java object. Copies share one JNI global reference, so
   * returning a cached layout or storing it in state doesn't create another.
   */
  class PreparedTextLayout {
   public:
    PreparedTextLayout() = default;
    // Loom: `hasReactTags` is false for a layout with no fragment tags (the plain-text path), which then needs no
    // new tags when another node reuses it.
    explicit PreparedTextLayout(jni::global_ref<JPreparedLayout> ref, bool hasReactTags = true)
        : state_(std::make_shared<State>(std::move(ref), hasReactTags))
    {
    }

    JPreparedLayout::javaobject get() const
    {
      return state_ ? state_->ref.get() : nullptr;
    }

    explicit operator bool() const noexcept
    {
      return state_ && state_->ref;
    }

    bool hasReactTags() const
    {
      return !state_ || state_->hasReactTags;
    }

    /**
     * Loom: the size measured from this layout under `constraints`, if it was measured under them and under the
     * same display metrics (`epoch`) before: the platform converts the size with the current density.
     */
    std::optional<Size> measuredSize(const LayoutConstraints &constraints, uint64_t epoch) const
    {
      if (!state_) {
        return std::nullopt;
      }
      std::lock_guard lock(state_->mutex);
      if (state_->hasMeasuredSize && state_->measuredEpoch == epoch && state_->measuredConstraints == constraints) {
        return state_->measuredSize;
      }
      return std::nullopt;
    }

    void storeMeasuredSize(const LayoutConstraints &constraints, uint64_t epoch, Size size) const
    {
      if (!state_) {
        return;
      }
      std::lock_guard lock(state_->mutex);
      state_->hasMeasuredSize = true;
      state_->measuredEpoch = epoch;
      state_->measuredConstraints = constraints;
      state_->measuredSize = size;
    }

   private:
    struct State {
      State(jni::global_ref<JPreparedLayout> layout, bool tags) : ref(std::move(layout)), hasReactTags(tags) {}
      const SafeReleaseJniRef<jni::global_ref<JPreparedLayout>> ref;
      const bool hasReactTags;
      mutable std::mutex mutex;
      bool hasMeasuredSize{false};
      uint64_t measuredEpoch{0};
      LayoutConstraints measuredConstraints{};
      Size measuredSize{};
    };
    std::shared_ptr<State> state_;
  };

  TextLayoutManager(const std::shared_ptr<const ContextContainer> &contextContainer);

  /*
   * Not copyable.
   */
  TextLayoutManager(const TextLayoutManager &) = delete;
  TextLayoutManager &operator=(const TextLayoutManager &) = delete;

  /*
   * Not movable.
   */
  TextLayoutManager(TextLayoutManager &&) = delete;
  TextLayoutManager &operator=(TextLayoutManager &&) = delete;

  /*
   * Measures `attributedString` using native text rendering infrastructure.
   */
  TextMeasurement measure(
      const AttributedStringBox &attributedStringBox,
      const ParagraphAttributes &paragraphAttributes,
      const TextLayoutContext &layoutContext,
      const LayoutConstraints &layoutConstraints) const;

  /**
   * Measures an AttributedString on the platform, as identified by some
   * opaque cache ID.
   */
  TextMeasurement measureCachedSpannableById(
      int64_t cacheId,
      const ParagraphAttributes &paragraphAttributes,
      const TextLayoutContext &layoutContext,
      const LayoutConstraints &layoutConstraints) const;

  /*
   * Measures lines of `attributedString` using native text rendering
   * infrastructure.
   */
  LinesMeasurements measureLines(
      const AttributedStringBox &attributedStringBox,
      const ParagraphAttributes &paragraphAttributes,
      const Size &size) const;

  /**
   * Create a platform representation of fully laid out text, to later be
   * reused.
   */
  PreparedTextLayout prepareLayout(
      const AttributedString &attributedString,
      const ParagraphAttributes &paragraphAttributes,
      const TextLayoutContext &layoutContext,
      const LayoutConstraints &layoutConstraints,
      TextLayoutManagerProfile *profile) const;

  // React Native's own signature, kept exported (libraries link against it).
  PreparedTextLayout prepareLayout(
      const AttributedString &attributedString,
      const ParagraphAttributes &paragraphAttributes,
      const TextLayoutContext &layoutContext,
      const LayoutConstraints &layoutConstraints) const;

  /**
   * Derive text and attachment measurements from a PreparedTextLayout.
   */
  TextMeasurement measurePreparedLayout(
      const PreparedTextLayout &layout,
      const TextLayoutContext &layoutContext,
      const LayoutConstraints &layoutConstraints) const;

  /** Measures a prepared, attachment-free layout without allocating a float array. */
  TextMeasurement measurePreparedLayoutSize(
      const PreparedTextLayout &layout,
      const TextLayoutContext &layoutContext,
      const LayoutConstraints &layoutConstraints,
      TextLayoutManagerProfile *profile = nullptr) const;

 private:
  std::shared_ptr<const ContextContainer> contextContainer_;
  TextMeasureCache textMeasureCache_;
  LineMeasureCache lineMeasureCache_;
  SimpleThreadSafeCache<PreparedTextCacheKey, PreparedTextLayout, -1 /* Set dynamically*/> preparedTextCache_;

  // Loom: single-style plain layouts by attributes. A new string with the same attributes lays out from one on the
  // platform, without encoding or decoding the attributes again.
  struct PlainTemplate {
    TextAttributes attributes;
    ParagraphAttributes paragraph;
    Float pointScaleFactor;
    PreparedTextLayout layout;
    bool plain{true};
  };
  mutable std::mutex plainTemplatesMutex_;
  mutable std::vector<PlainTemplate> plainTemplates_;
};

} // namespace facebook::react
