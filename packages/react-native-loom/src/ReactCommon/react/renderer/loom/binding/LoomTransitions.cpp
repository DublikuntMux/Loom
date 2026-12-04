/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#include "LoomTransitions.h"

#include <react/renderer/loom/core/LoomSources.h>

#include <react/renderer/loom/core/LoomRenderer.h>
#include <react/renderer/runtimescheduler/LoomFrameMonitor.h>
#include <react/renderer/runtimescheduler/LoomSettings.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cmath>
#include <string>
#include <tuple>
#include <variant>

namespace facebook::react {

namespace {

/** `Color` is a paragraph's text color: it animates through `textColor`, not the view's props. */
constexpr std::array<LoomPropKey, 6> kPaintKeys = {
    LoomKey::Opacity,
    LoomKey::BackgroundColor,
    LoomKey::BorderRadius,
    LoomKey::Transform,
    LoomKey::BorderColor,
    LoomKey::Color,
};
constexpr size_t kTextColorIndex = 5;

bool isColorKey(LoomPropKey key) {
  return key == LoomKey::BackgroundColor || key == LoomKey::BorderColor || key == LoomKey::Color;
}

/** Every transition applies at once: the `transitions` setting is off, or the system asks for reduced motion. */
bool instant() {
  return !LoomSettings::enabled(LoomSettingId::Transitions) || LoomMediaState::current().reduceMotion;
}

double nowSeconds() {
  return std::chrono::duration<double>(std::chrono::steady_clock::now().time_since_epoch()).count();
}

LoomPropKey transitionKey() {
  static std::atomic<LoomPropKey> cached{0};
  auto key = cached.load(std::memory_order_relaxed);
  if (key == 0) {
    key = LoomPropKeys::find("transition");
    if (key != 0) {
      cached.store(key, std::memory_order_relaxed);
    }
  }
  return key;
}

/** CSS `cubic-bezier(x1, y1, x2, y2)` at `t`. */
double cubicBezier(const std::array<double, 4>& c, double t) {
  if (t <= 0 || t >= 1) {
    return std::clamp(t, 0.0, 1.0);
  }
  auto at = [](double a, double b, double s) {
    const double u = 1 - s;
    return 3 * u * u * s * a + 3 * u * s * s * b + s * s * s;
  };
  // Solve x(s) = t for s (Newton, then bisection), then return y(s).
  double s = t;
  for (int i = 0; i < 8; ++i) {
    const double x = at(c[0], c[2], s) - t;
    const double u = 1 - s;
    const double dx = 3 * u * u * c[0] + 6 * u * s * (c[2] - c[0]) + 3 * s * s * (1 - c[2]);
    if (std::abs(x) < 1e-6 || std::abs(dx) < 1e-6) {
      break;
    }
    s = std::clamp(s - x / dx, 0.0, 1.0);
  }
  double lo = 0, hi = 1;
  for (int i = 0; i < 20 && std::abs(at(c[0], c[2], s) - t) > 1e-6; ++i) {
    (at(c[0], c[2], s) < t ? lo : hi) = s;
    s = (lo + hi) / 2;
  }
  return at(c[1], c[3], s);
}

uint32_t colorOf(const LoomValue& value) {
  return static_cast<uint32_t>(static_cast<int64_t>(value.asDouble()));
}

double mix(double from, double to, double p) {
  return from + (to - from) * p;
}

/** Whether `from` can animate to `to`: both numbers, or two transforms with the same operations. */
bool interpolatable(LoomPropKey key, const LoomValue& from, const LoomValue& to) {
  if (key == LoomKey::Transform) {
    if (!from.isTransform() || !to.isTransform()) {
      return false;
    }
    const auto& a = from.transform()->operations;
    const auto& b = to.transform()->operations;
    if (a.size() != b.size()) {
      return false;
    }
    for (size_t i = 0; i < a.size(); ++i) {
      if (a[i].op != b[i].op || a[i].unit != b[i].unit || a[i].op == LoomTransform::Op::Matrix) {
        return false;
      }
    }
    return true;
  }
  return from.isNumber() && to.isNumber();
}

LoomValue interpolate(LoomPropKey key, const LoomValue& from, const LoomValue& to, double p) {
  if (key == LoomKey::Transform) {
    auto* result = new LoomTransform();
    result->operations = from.transform()->operations;
    const auto& target = to.transform()->operations;
    for (size_t i = 0; i < result->operations.size(); ++i) {
      result->operations[i].value = mix(result->operations[i].value, target[i].value, p);
    }
    return LoomValue::adopt(result);
  }
  if (isColorKey(key)) {
    const uint32_t a = colorOf(from);
    const uint32_t b = colorOf(to);
    uint32_t out = 0;
    for (int shift = 0; shift < 32; shift += 8) {
      const double channel = mix((a >> shift) & 0xff, (b >> shift) & 0xff, p);
      out |= static_cast<uint32_t>(std::lround(std::clamp(channel, 0.0, 255.0))) << shift;
    }
    // Keep the host's color form: Android sends colors as signed 32-bit, iOS as unsigned.
    const bool signedForm = from.asDouble() < 0 || to.asDouble() < 0;
    return LoomValue(signedForm ? static_cast<int64_t>(static_cast<int32_t>(out)) : static_cast<int64_t>(out));
  }
  return LoomValue(mix(from.asDouble(), to.asDouble(), p));
}

} // namespace

struct LoomTransitions::Config {
  struct Timing {
    double duration{0.25};
    double delay{0};
    std::array<double, 4> easing{0.25, 0.1, 0.25, 1.0};
    bool linear{false};

    double progress(double elapsed) const {
      if (duration <= 0) {
        return 1;
      }
      const double t = std::clamp(elapsed / duration, 0.0, 1.0);
      return linear ? t : cubicBezier(easing, t);
    }
  };

  double duration{0.25};
  double delay{0};
  std::array<double, 4> easing{0.25, 0.1, 0.25, 1.0};
  bool linear{false};
  bool layout{true};
  std::array<bool, kPaintKeys.size()> paint{true, true, true, true, true, true};
  /** The array form: each paint key's own timing (`keyTimings`) instead of the shared one. */
  bool perKey{false};
  std::array<Timing, kPaintKeys.size()> keyTimings{};
  /** A different `id` starts over: the view takes its new values at once (a recycled list cell). */
  double id{-1};

  Timing shared() const {
    return Timing{duration, delay, easing, linear};
  }

  /** The timing of paint key `index`. */
  Timing timingOf(size_t index) const {
    return perKey ? keyTimings[index] : shared();
  }

  double progress(double elapsed) const {
    return shared().progress(elapsed);
  }

  /**
   * Reads `transition`: a duration in ms, `{duration, delay, easing, properties}`, or an array of those objects
   * (each property takes the first entry that names it; the frame takes the first naming `layout` or `all`).
   * Invalid parts keep defaults.
   */
  static Config parse(const LoomValue& value) {
    auto config = parseOne(value);
    if (instant()) {
      config.duration = 0;
      config.delay = 0;
      for (auto& timing : config.keyTimings) {
        timing.duration = 0;
        timing.delay = 0;
      }
    }
    return config;
  }

  static Config parseOne(const LoomValue& value) {
    if (const auto* entries = value.array(); entries != nullptr) {
      Config merged;
      merged.layout = false;
      merged.paint.fill(false);
      merged.perKey = true;
      for (const auto& item : entries->items) {
        if (!item.isObject()) {
          continue;
        }
        const auto entry = parseOne(item);
        for (size_t i = 0; i < kPaintKeys.size(); ++i) {
          if (entry.paint[i] && !merged.paint[i]) {
            merged.paint[i] = true;
            merged.keyTimings[i] = entry.shared();
          }
        }
        if (entry.layout && !merged.layout) {
          merged.layout = true;
          merged.duration = entry.duration;
          merged.delay = entry.delay;
          merged.easing = entry.easing;
          merged.linear = entry.linear;
          merged.id = entry.id;
        }
      }
      return merged;
    }
    Config config;
    if (value.isNumber()) {
      if (value.asDouble() >= 0) {
        config.duration = value.asDouble() / 1000.0;
      }
      return config;
    }
    if (!value.isObject()) {
      return config;
    }
    if (const auto* id = value.get("id"); id != nullptr && id->isNumber()) {
      config.id = id->asDouble();
    }
    if (const auto* duration = value.get("duration");
        duration != nullptr && duration->isNumber() && duration->asDouble() >= 0) {
      config.duration = duration->asDouble() / 1000.0;
    }
    if (const auto* delay = value.get("delay"); delay != nullptr && delay->isNumber() && delay->asDouble() >= 0) {
      config.delay = delay->asDouble() / 1000.0;
    }
    if (const auto* easing = value.get("easing"); easing != nullptr) {
      if (easing->isString()) {
        const auto& name = easing->getString();
        if (name == "linear") {
          config.linear = true;
        } else if (name == "ease-in") {
          config.easing = {0.42, 0, 1, 1};
        } else if (name == "ease-out") {
          config.easing = {0, 0, 0.58, 1};
        } else if (name == "ease-in-out") {
          config.easing = {0.42, 0, 0.58, 1};
        }
      } else if (easing->isArray() && easing->array() != nullptr) {
        const auto* array = easing->array();
        if (array->items.size() == 4) {
          for (size_t i = 0; i < 4; ++i) {
            config.easing[i] = array->items[i].isNumber() ? array->items[i].asDouble() : config.easing[i];
          }
        }
      }
    }
    if (const auto* properties = value.get("properties");
        properties != nullptr && properties->isArray() && properties->array() != nullptr) {
      config.layout = false;
      config.paint.fill(false);
      for (const auto& item : properties->array()->items) {
        if (!item.isString()) {
          continue;
        }
        const auto& name = item.getString();
        if (name == "all") {
          config.layout = true;
          config.paint.fill(true);
        } else if (name == "layout") {
          config.layout = true;
        } else {
          for (size_t i = 0; i < kPaintKeys.size(); ++i) {
            if (LoomPropKeys::nameOf(kPaintKeys[i]) == name) {
              config.paint[i] = true;
            }
          }
        }
      }
    }
    return config;
  }
};

struct LoomTransitions::PropAnimation {
  bool running{false};
  LoomValue from;
  LoomValue to;
  double start{0};
};

struct LoomTransitions::ViewState {
  Config config;
  /** The committed value of each paint key (`kPaintKeys` order), and whether it is known. */
  std::array<LoomValue, kPaintKeys.size()> values;
  std::array<bool, kPaintKeys.size()> known{};
  std::array<PropAnimation, kPaintKeys.size()> animations;
  bool hasFrame{false};
  DirectLayoutOperation frame{};
  bool frameRunning{false};
  DirectLayoutOperation frameFrom{};
  double frameStart{0};

  LoomValue currentValue(size_t index, double now) const {
    const auto& animation = animations[index];
    if (!animation.running) {
      return values[index];
    }
    return interpolate(
        kPaintKeys[index], animation.from, animation.to, config.timingOf(index).progress(now - animation.start));
  }

  DirectLayoutOperation currentFrame(double now) const {
    if (!frameRunning) {
      return frame;
    }
    const double p = config.progress(now - frameStart);
    auto out = frame;
    out.x = static_cast<float>(mix(frameFrom.x, frame.x, p));
    out.y = static_cast<float>(mix(frameFrom.y, frame.y, p));
    out.width = static_cast<float>(mix(frameFrom.width, frame.width, p));
    out.height = static_cast<float>(mix(frameFrom.height, frame.height, p));
    return out;
  }

  bool running() const {
    if (frameRunning) {
      return true;
    }
    for (const auto& animation : animations) {
      if (animation.running) {
        return true;
      }
    }
    return false;
  }

  bool sameFrame(const DirectLayoutOperation& op) const {
    return op.x == frame.x && op.y == frame.y && op.width == frame.width && op.height == frame.height;
  }

  /** Moves toward `op` from the frame on screen; writes that frame into `op`. */
  void startFrame(DirectLayoutOperation& op, double now) {
    frameFrom = currentFrame(now);
    frame = op;
    frameRunning = true;
    frameStart = now + config.delay;
    op.x = frameFrom.x;
    op.y = frameFrom.y;
    op.width = frameFrom.width;
    op.height = frameFrom.height;
  }

  void record(const LoomProps& props) {
    for (size_t i = 0; i < kPaintKeys.size(); ++i) {
      if (const auto* value = props.get(kPaintKeys[i])) {
        values[i] = *value;
        known[i] = true;
      }
    }
  }
};

struct LoomTransitions::TextAnimation {
  SurfaceId surface{};
  PropAnimation animation;
  Config::Timing timing;

  LoomValue current(double now) const {
    return animation.running
        ? interpolate(LoomKey::Color, animation.from, animation.to, timing.progress(now - animation.start))
        : animation.to;
  }
};

struct LoomTransitions::Surface {
  std::unordered_map<Tag, std::unique_ptr<ViewState>> views;
  /** Views without `transition` moving with one (frame only); dropped when they settle. */
  std::unordered_map<Tag, std::unique_ptr<ViewState>> followers;
  /** The last frame sent for every view, so a follower knows where it starts. */
  std::unordered_map<Tag, DirectLayoutOperation> frames;
};

LoomTransitions::LoomTransitions(Host host) : host_(std::move(host)) {}

LoomTransitions::~LoomTransitions() {
  if (subscription_ != 0) {
    LoomDisplayLink::remove(subscription_);
  }
}

bool LoomTransitions::used() {
  return transitionKey() != 0;
}

void LoomTransitions::processBatch(
    SurfaceId surfaceId,
    LoomMountBatch& batch,
    const LoomLayoutAnimationGeometry& geometry) {
  const auto key = transitionKey();
  if (key == 0) {
    return;
  }
  std::lock_guard<std::mutex> lock(mutex_);
  auto& surface = surfaces_[surfaceId];
  auto& views = surface.views;
  const double now = nowSeconds();
  bool started = false;
  /** Layout ops of views without `transition`, with the frame they had before this batch. */
  std::vector<std::pair<DirectLayoutOperation*, std::optional<DirectLayoutOperation>>> moved;
  /** Views whose frame animation started here, and the config their followers take. */
  std::vector<std::pair<Tag, Config>> triggers;

  for (auto& operation : batch.operations) {
    std::visit(
        [&](auto& op) {
          using T = std::decay_t<decltype(op)>;
          if constexpr (std::is_same_v<T, DirectCreateOperation>) {
            if (const auto* value = op.props.get(key)) {
              auto state = std::make_unique<ViewState>();
              state->config = Config::parse(*value);
              state->record(op.props);
              views[op.tag] = std::move(state);
            }
          } else if constexpr (std::is_same_v<T, DirectUpdatePropsOperation>) {
            const auto* value = op.props.get(key);
            if (value == nullptr) {
              if (const auto* full = geometry.propsOf(op.tag)) {
                value = full->get(key);
              }
            }
            auto found = views.find(op.tag);
            if (value == nullptr || value->isNull()) {
              if (found != views.end()) {
                views.erase(found); // `transition` removed: the commit's values apply at once
              }
              return;
            }
            if (found == views.end()) {
              auto state = std::make_unique<ViewState>();
              state->config = Config::parse(*value);
              if (const auto* full = geometry.propsOf(op.tag)) {
                state->record(*full);
              }
              state->record(op.props);
              views[op.tag] = std::move(state);
              return; // the first commit with `transition` has no previous value to animate from
            }
            auto config = Config::parse(*value);
            if (config.id != found->second->config.id) {
              auto state = std::make_unique<ViewState>();
              state->config = config;
              if (const auto* full = geometry.propsOf(op.tag)) {
                state->record(*full);
              }
              state->record(op.props);
              found->second = std::move(state);
              return; // a new id: this commit's values apply at once
            }
            auto& state = *found->second;
            state.config = config;
            LoomProps rewritten = op.props;
            bool changed = false;
            for (size_t i = 0; i < kPaintKeys.size(); ++i) {
              const auto* next = i == kTextColorIndex ? nullptr : op.props.get(kPaintKeys[i]);
              if (next == nullptr) {
                continue;
              }
              auto& animation = state.animations[i];
              if (!state.config.paint[i] || !state.known[i] || LoomSources::shared().owns(op.tag, kPaintKeys[i])) {
                animation.running = false;
                state.values[i] = *next;
                state.known[i] = true;
                continue;
              }
              if (*next == state.values[i]) {
                if (animation.running) {
                  rewritten.set(kPaintKeys[i], state.currentValue(i, now)); // keep the frame on screen
                  changed = true;
                }
                continue;
              }
              const auto from = state.currentValue(i, now);
              state.values[i] = *next;
              if (!interpolatable(kPaintKeys[i], from, *next)) {
                animation.running = false;
                continue;
              }
              animation = PropAnimation{true, from, *next, now + state.config.timingOf(i).delay};
              rewritten.set(kPaintKeys[i], from);
              changed = true;
              started = true;
            }
            if (changed) {
              op.props = std::move(rewritten);
              op.parsedProps = nullptr;
            }
          } else if constexpr (std::is_same_v<T, DirectLayoutOperation>) {
            auto cached = surface.frames.find(op.tag);
            std::optional<DirectLayoutOperation> previous;
            if (cached != surface.frames.end()) {
              previous = cached->second;
              cached->second = op;
            } else {
              surface.frames.emplace(op.tag, op);
            }
            auto found = views.find(op.tag);
            if (found == views.end()) {
              moved.emplace_back(&op, previous);
              return;
            }
            auto& state = *found->second;
            if (!state.hasFrame || !state.config.layout) {
              state.frame = op;
              state.hasFrame = true;
              state.frameRunning = false;
              return;
            }
            if (state.sameFrame(op)) {
              if (state.frameRunning) {
                const auto current = state.currentFrame(now);
                op.x = current.x;
                op.y = current.y;
                op.width = current.width;
                op.height = current.height;
              }
              state.frame.parentTag = op.parentTag;
              return;
            }
            state.startFrame(op, now);
            triggers.emplace_back(op.tag, state.config);
            started = true;
          } else if constexpr (std::is_same_v<T, DirectInsertOperation>) {
            if (!op.hasLayout) {
              return;
            }
            surface.frames[op.tag] = DirectLayoutOperation{
                op.tag, op.parentTag, op.displayType, op.layoutDirection, op.x, op.y, op.width, op.height};
            auto found = views.find(op.tag);
            if (found != views.end()) {
              auto& state = *found->second;
              state.frame = DirectLayoutOperation{
                  op.tag, op.parentTag, op.displayType, op.layoutDirection, op.x, op.y, op.width, op.height};
              state.hasFrame = true;
            }
          } else if constexpr (std::is_same_v<T, DirectDeleteOperation>) {
            views.erase(op.tag);
            surface.followers.erase(op.tag);
            surface.frames.erase(op.tag);
          }
        },
        operation);
  }
  if (!triggers.empty()) {
    started = follow(surface, moved, triggers, geometry, now) || started;
  } else {
    for (auto& [op, previous] : moved) {
      surface.followers.erase(op->tag); // a later commit moved it on its own: no longer following
    }
  }
  if (started) {
    ensureRunning();
  }
}

std::optional<LoomValue> LoomTransitions::textColor(
    SurfaceId surfaceId,
    Tag tag,
    const LoomValue& from,
    const LoomValue& to,
    const LoomValue& transition) {
  const auto config = Config::parse(transition);
  const auto timing = config.timingOf(kTextColorIndex);
  std::lock_guard<std::mutex> lock(mutex_);
  const double now = nowSeconds();
  auto found = texts_.find(tag);
  // From the color on screen: a change during an animation continues from where it is.
  const auto shown = found != texts_.end() && found->second.surface == surfaceId && found->second.animation.running
      ? found->second.current(now)
      : from;
  if (!config.paint[kTextColorIndex] || (timing.duration <= 0 && timing.delay <= 0) ||
      !interpolatable(LoomKey::Color, shown, to)) {
    if (found != texts_.end()) {
      texts_.erase(found);
    }
    return std::nullopt;
  }
  texts_[tag] = TextAnimation{surfaceId, PropAnimation{true, shown, to, now + timing.delay}, timing};
  ensureRunning();
  return shown;
}

bool LoomTransitions::follow(
    Surface& surface,
    std::vector<std::pair<DirectLayoutOperation*, std::optional<DirectLayoutOperation>>>& moved,
    const std::vector<std::pair<Tag, Config>>& triggers,
    const LoomLayoutAnimationGeometry& geometry,
    double now) {
  // The containers a trigger's size change can push: its parent and every ancestor above it.
  std::unordered_map<Tag, const Config*> containers;
  for (const auto& [tag, config] : triggers) {
    for (Tag parent = geometry.parentOf(tag); parent != 0; parent = geometry.parentOf(parent)) {
      if (!containers.emplace(parent, &config).second) {
        break;
      }
    }
  }
  bool started = false;
  for (auto& [op, previous] : moved) {
    // The mounted parent too: a flattened (layout-only) parent moves its children's native frames.
    auto container = containers.find(op->parentTag);
    if (container == containers.end()) {
      container = containers.find(geometry.parentOf(op->tag));
    }
    if (container == containers.end()) {
      surface.followers.erase(op->tag);
      continue;
    }
    // An absolutely positioned view is never pushed by a sibling's size: it moved on its own (a recycled list cell
    // placed by FlashList or LegendList) and takes its new frame at once.
    if (const auto* props = geometry.propsOf(op->tag); props != nullptr && props->stringAt(LoomKey::Position) == "absolute") {
      surface.followers.erase(op->tag);
      continue;
    }
    auto found = surface.followers.find(op->tag);
    if (found == surface.followers.end()) {
      if (!previous) {
        continue; // first frame: nothing to move from
      }
      auto state = std::make_unique<ViewState>();
      state->frame = *previous;
      state->hasFrame = true;
      found = surface.followers.emplace(op->tag, std::move(state)).first;
    }
    auto& state = *found->second;
    state.config = *container->second;
    state.startFrame(*op, now);
    started = true;
  }
  return started;
}

void LoomTransitions::ensureRunning() {
  if (subscription_ != 0) {
    return;
  }
  std::weak_ptr<LoomTransitions> weak = weak_from_this();
  subscription_ = LoomDisplayLink::add([weak](double) {
    if (auto self = weak.lock()) {
      self->frame();
    }
  });
}

bool LoomTransitions::stepFrame(ViewState& state, LoomMountBatch& batch, double now) {
  if (!state.frameRunning) {
    return false;
  }
  if (now < state.frameStart) {
    return true;
  }
  const bool done = now - state.frameStart >= state.config.duration;
  batch.append(done ? state.frame : state.currentFrame(now));
  state.frameRunning = !done;
  return !done;
}

void LoomTransitions::frame() {
  std::vector<std::pair<Tag, LoomProps>> paint;
  std::vector<std::pair<SurfaceId, LoomMountBatch>> frames;
  std::vector<std::tuple<SurfaceId, Tag, LoomProps>> texts;
  bool running = false;
  {
    std::lock_guard<std::mutex> lock(mutex_);
    const double now = nowSeconds();
    for (auto surface = surfaces_.begin(); surface != surfaces_.end();) {
      if (host_.isSurfaceActive && !host_.isSurfaceActive(surface->first)) {
        surface = surfaces_.erase(surface);
        continue;
      }
      LoomMountBatch batch;
      batch.animationFrame = true;
      for (auto& [tag, statePointer] : surface->second.views) {
        auto& state = *statePointer;
        LoomProps props;
        for (size_t i = 0; i < kPaintKeys.size(); ++i) {
          auto& animation = state.animations[i];
          if (!animation.running || now < animation.start) {
            running = running || animation.running;
            continue;
          }
          const bool done = now - animation.start >= state.config.timingOf(i).duration;
          props.set(kPaintKeys[i], done ? animation.to : state.currentValue(i, now));
          animation.running = !done;
          running = running || !done;
        }
        if (!props.empty()) {
          paint.emplace_back(tag, std::move(props));
        }
        running = stepFrame(state, batch, now) || running;
      }
      auto& followers = surface->second.followers;
      for (auto follower = followers.begin(); follower != followers.end();) {
        if (stepFrame(*follower->second, batch, now)) {
          running = true;
          ++follower;
        } else {
          follower = followers.erase(follower);
        }
      }
      if (!batch.operations.empty()) {
        frames.emplace_back(surface->first, std::move(batch));
      }
      ++surface;
    }
    for (auto text = texts_.begin(); text != texts_.end();) {
      auto& animation = text->second.animation;
      if (now < animation.start) {
        running = true;
        ++text;
        continue;
      }
      const bool done = now - animation.start >= text->second.timing.duration;
      LoomProps props;
      props.set(LoomKey::Color, done ? animation.to : text->second.current(now));
      texts.emplace_back(text->second.surface, text->first, std::move(props));
      if (done) {
        text = texts_.erase(text);
      } else {
        running = true;
        ++text;
      }
    }
    if (!running && subscription_ != 0) {
      LoomDisplayLink::remove(subscription_);
      subscription_ = 0;
    }
  }
  if (!paint.empty() && host_.applyPaint) {
    host_.applyPaint(paint);
  }
  for (auto& [surfaceId, batch] : frames) {
    host_.applyBatch(surfaceId, std::move(batch));
  }
  std::vector<Tag> gone;
  for (auto& [surfaceId, tag, props] : texts) {
    if (!host_.applyText || !host_.applyText(surfaceId, tag, std::move(props))) {
      gone.push_back(tag);
    }
  }
  if (!gone.empty()) {
    std::lock_guard<std::mutex> lock(mutex_);
    for (const auto tag : gone) {
      texts_.erase(tag);
    }
  }
}

} // namespace facebook::react
