/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#pragma once

#include <react/renderer/core/ReactPrimitives.h>

#include <cstddef>
#include <cstdint>
#include <string>

namespace facebook::react {

/**
 * Interaction and element states a style can key on (`':pressed': {...}`), in the order their styles apply
 * (later wins). Event states are set natively (`LoomRenderer::setInteraction`); `Checked`, `Selected` and `Disabled`
 * are read from the node's own accessibility props.
 */
enum class LoomStateKind : uint8_t {
  Hovered,
  FocusWithin,
  Focused,
  Pressed,
  Checked,
  Selected,
  PlaceholderShown,
  Stuck,
  Disabled,
  Count,
};
constexpr size_t kLoomStateCount = static_cast<size_t>(LoomStateKind::Count);

/**
 * The device conditions a `when` entry can name (`colorScheme`, `reduceMotion`). Process-wide: set by the
 * platform (or JavaScript) and read when queries resolve.
 */
struct LoomMediaState {
  /** 0 unknown, 1 light, 2 dark. */
  uint8_t colorScheme{0};
  bool reduceMotion{false};
  static LoomMediaState current();
  /** Stores the state; true when it changed. */
  static bool set(LoomMediaState state);
};

/**
 * The platform's entry points for interaction states: light enough for a touch handler to include. A view no Loom
 * surface has mounted, or a state no style declares, costs one load. Any thread.
 */
namespace loom_interaction {
void setState(Tag tag, LoomStateKind kind, bool on);
void setMedia(LoomMediaState state);
/** The window's safe area insets in points (`env(safe-area-inset-*)`). */
void setSafeArea(double top, double right, double bottom, double left);
} // namespace loom_interaction

/** The platform's producers of native sources (`LoomSources`), light enough for a view to include. UI thread. */
namespace loom_sources {
void scrolled(Tag scrollTag, double x, double y);
/** A view's pan: translation and velocity (points per second) of the fingers' centroid, and how many are down. */
void panned(Tag tag, double x, double y, bool active, double vx = 0, double vy = 0, int fingers = 1);
/** A view's pinch scale (1 at rest), rotation in degrees, focal point in its coordinates, whether a finger is down, and
 * how many are. */
void gestured(Tag tag, double scale, double rotation, double focalX, double focalY, bool pressed, int fingers = 1);
/** A pointer over a view, in its coordinates; `inside` false once it leaves. */
void pointed(Tag tag, double x, double y, bool inside);
/** The keyboard's height over the window bottom in points, and its progress toward the shown height (0..1). */
void keyboard(double height, double progress);
} // namespace loom_sources

/**
 * Native problems about one view, shown in development with the React component path of the view
 * (`in Screen > Header > Avatar > Image`). False when no development JavaScript listens (release builds): the caller
 * then logs it the way it always did.
 */
namespace loom_diagnostics {
bool reportViewProblem(Tag tag, const std::string& message, bool isError);
} // namespace loom_diagnostics

} // namespace facebook::react
