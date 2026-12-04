/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#include "LoomSources.h"
#include "LoomStyleMath.h"
#include "LoomInteraction.h"

#include <folly/json.h>

#include <algorithm>
#include <cmath>
#include <stdexcept>

namespace facebook::react {

namespace {

std::mutex& hooksMutex() {
  static std::mutex mutex;
  return mutex;
}
LoomSources::Applier& applierHook() {
  static LoomSources::Applier hook;
  return hook;
}
LoomSources::PanAttacher& panHook() {
  static LoomSources::PanAttacher hook;
  return hook;
}
LoomSources::KeyboardTracker& keyboardHook() {
  static LoomSources::KeyboardTracker hook;
  return hook;
}
LoomSources::StuckReporter& stuckHook() {
  static LoomSources::StuckReporter hook;
  return hook;
}

template <typename Hook>
Hook copyHook(Hook& hook) {
  std::lock_guard lock(hooksMutex());
  return hook;
}

std::string describe(const folly::dynamic& value) {
  try {
    return folly::toJson(value);
  } catch (...) {
    return "?";
  }
}

constexpr const char* kTransformOps[] = {"translateX", "translateY", "scale", "scaleX", "scaleY", "rotate", "rotateZ"};

} // namespace

std::atomic<bool> LoomSources::used_{false};

bool LoomSources::StickyGeometry::operator==(const StickyGeometry& other) const {
  return scrollTag == other.scrollTag && vertical == other.vertical && start == other.start && size == other.size &&
      parentStart == other.parentStart && parentEnd == other.parentEnd && viewport == other.viewport &&
      inset == other.inset && endInset == other.endInset;
}

LoomSources& LoomSources::shared() {
  static auto* sources = new LoomSources();
  return *sources;
}

void LoomSources::setApplier(Applier applier) {
  std::lock_guard lock(hooksMutex());
  applierHook() = std::move(applier);
}

void LoomSources::setPanAttacher(PanAttacher attacher) {
  std::lock_guard lock(hooksMutex());
  panHook() = std::move(attacher);
}

void LoomSources::setKeyboardTracker(KeyboardTracker tracker) {
  std::lock_guard lock(hooksMutex());
  keyboardHook() = std::move(tracker);
}

void LoomSources::setStuckReporter(StuckReporter reporter) {
  std::lock_guard lock(hooksMutex());
  stuckHook() = std::move(reporter);
}

void LoomSources::attach(Tag tag, uint32_t sourceId, Kind kind) {
  used_.store(true, std::memory_order_relaxed);
  bool pan = false;
  {
    std::lock_guard lock(mutex_);
    const auto previous = producers_.find(tag);
    if (previous != producers_.end() && previous->second == std::make_pair(sourceId, kind)) {
      return;
    }
    producers_[tag] = {sourceId, kind};
    pan = kind == Kind::Pan;
  }
  if (pan) {
    if (auto attacher = copyHook(panHook())) {
      attacher(tag, true);
    }
  }
}

void LoomSources::detach(Tag tag) {
  bool pan = false;
  {
    std::lock_guard lock(mutex_);
    const auto found = producers_.find(tag);
    if (found == producers_.end()) {
      return;
    }
    pan = found->second.second == Kind::Pan;
    producers_.erase(found);
  }
  if (pan) {
    if (auto attacher = copyHook(panHook())) {
      attacher(tag, false);
    }
  }
}

namespace {
/** Two host colors mixed per channel; keeps the host's form (Android sends signed 32-bit, iOS unsigned). */
double mixColor(double from, double to, double t) {
  const auto a = static_cast<uint32_t>(static_cast<int64_t>(from));
  const auto b = static_cast<uint32_t>(static_cast<int64_t>(to));
  uint32_t out = 0;
  for (int shift = 0; shift < 32; shift += 8) {
    const double channel = ((a >> shift) & 0xff) + ((double((b >> shift) & 0xff) - double((a >> shift) & 0xff)) * t);
    out |= static_cast<uint32_t>(std::lround(std::clamp(channel, 0.0, 255.0))) << shift;
  }
  return from < 0 || to < 0 ? static_cast<double>(static_cast<int32_t>(out)) : static_cast<double>(out);
}
} // namespace

uint32_t LoomSources::parse(const folly::dynamic& value, std::vector<Expr>& nodes, std::vector<uint64_t>& sources) {
  Expr expr;
  if (value.isNumber()) {
    expr.op = Expr::Op::Const;
    expr.value = value.asDouble();
    nodes.push_back(std::move(expr));
    return static_cast<uint32_t>(nodes.size() - 1);
  }
  if (!value.isArray() || value.empty() || !value[0].isString()) {
    throw std::invalid_argument("expected a number or [operation, ...], got " + describe(value));
  }
  const auto& op = value[0].getString();
  const auto argument = [&](size_t index) {
    if (index >= value.size()) {
      throw std::invalid_argument("'" + op + "' is missing argument " + std::to_string(index) + ": " + describe(value));
    }
    return parse(value[index], nodes, sources);
  };
  if (op == "source") {
    if (value.size() != 3 || !value[1].isNumber() || !value[2].isNumber()) {
      throw std::invalid_argument("expected ['source', id, channel], got " + describe(value));
    }
    expr.op = Expr::Op::Source;
    expr.source = keyOf(static_cast<uint32_t>(value[1].asInt()), static_cast<uint8_t>(value[2].asInt()));
    sources.push_back(expr.source);
  } else if (op == "add" || op == "sub" || op == "mul" || op == "div" || op == "min" || op == "max") {
    expr.op = op == "add" ? Expr::Op::Add
        : op == "sub"     ? Expr::Op::Sub
        : op == "mul"     ? Expr::Op::Mul
        : op == "div"     ? Expr::Op::Div
        : op == "min"     ? Expr::Op::Min
                          : Expr::Op::Max;
    expr.args = {argument(1), argument(2)};
  } else if (op == "clamp") {
    expr.op = Expr::Op::Clamp;
    expr.args = {argument(1), argument(2), argument(3)};
  } else if (op == "interpolate" || op == "interpolateColor") {
    expr.color = op == "interpolateColor";
    if (value.size() != 6 || !value[2].isArray() || !value[3].isArray() || value[2].size() != value[3].size() ||
        value[2].size() < 2) {
      throw std::invalid_argument(
          "expected ['interpolate', value, inputs, outputs, clampStart, clampEnd] with two or more inputs and as many "
          "outputs, got " +
          describe(value));
    }
    expr.op = Expr::Op::Interpolate;
    expr.args = {argument(1)};
    for (size_t i = 0; i < value[2].size(); ++i) {
      if (!value[2][i].isNumber() || !value[3][i].isNumber()) {
        throw std::invalid_argument("interpolate ranges must hold numbers, got " + describe(value));
      }
      expr.inputs.push_back(value[2][i].asDouble());
      expr.outputs.push_back(value[3][i].asDouble());
      if (i > 0 && expr.inputs[i] < expr.inputs[i - 1]) {
        throw std::invalid_argument("interpolate inputs must not decrease, got " + describe(value[2]));
      }
    }
    expr.clampStart = value[4].isBool() && value[4].asBool();
    expr.clampEnd = value[5].isBool() && value[5].asBool();
  } else {
    throw std::invalid_argument("unknown operation '" + op + "' in " + describe(value));
  }
  nodes.push_back(std::move(expr));
  return static_cast<uint32_t>(nodes.size() - 1);
}

double LoomSources::evaluate(const std::vector<Expr>& nodes, uint32_t index) const {
  const auto& expr = nodes[index];
  const auto arg = [&](size_t i) { return evaluate(nodes, expr.args[i]); };
  switch (expr.op) {
    case Expr::Op::Const:
      return expr.value;
    case Expr::Op::Source: {
      const auto found = values_.find(expr.source);
      return found != values_.end() ? found->second : 0;
    }
    case Expr::Op::Add:
      return arg(0) + arg(1);
    case Expr::Op::Sub:
      return arg(0) - arg(1);
    case Expr::Op::Mul:
      return arg(0) * arg(1);
    case Expr::Op::Div: {
      const double divisor = arg(1);
      return divisor == 0 ? 0 : arg(0) / divisor;
    }
    case Expr::Op::Min:
      return std::min(arg(0), arg(1));
    case Expr::Op::Max:
      return std::max(arg(0), arg(1));
    case Expr::Op::Clamp:
      return std::clamp(arg(0), arg(1), std::max(arg(1), arg(2)));
    case Expr::Op::Interpolate: {
      const double x = arg(0);
      const auto& in = expr.inputs;
      const auto& out = expr.outputs;
      if (x <= in.front() && expr.clampStart) {
        return out.front();
      }
      if (x >= in.back() && expr.clampEnd) {
        return out.back();
      }
      size_t i = 1;
      while (i < in.size() - 1 && x > in[i]) {
        ++i;
      }
      const double span = in[i] - in[i - 1];
      const double t = span == 0 ? 0 : (x - in[i - 1]) / span;
      if (expr.color) {
        return mixColor(out[i - 1], out[i], std::clamp(t, 0.0, 1.0));
      }
      return out[i - 1] + (out[i] - out[i - 1]) * t;
    }
  }
  return 0;
}

void LoomSources::bind(Tag tag, const folly::dynamic& spec) {
  used_.store(true, std::memory_order_relaxed);
  Binding binding;
  if (const auto* props = spec.get_ptr("props"); props != nullptr && props->isObject()) {
    for (const auto& [name, expression] : props->items()) {
      const auto key = LoomPropKeys::idOf(name.asString());
      binding.props.emplace_back(key, parse(expression, binding.nodes, binding.sources));
    }
  }
  if (const auto* transform = spec.get_ptr("transform"); transform != nullptr && transform->isArray()) {
    for (const auto& item : *transform) {
      if (!item.isArray() || item.size() != 2 || !item[0].isString()) {
        throw std::invalid_argument("transform entries must be [operation, expression], got " + describe(item));
      }
      const auto& name = item[0].getString();
      if (std::find(std::begin(kTransformOps), std::end(kTransformOps), name) == std::end(kTransformOps)) {
        throw std::invalid_argument("transform operation '" + name + "' cannot take a native value");
      }
      binding.transform.emplace_back(name, parse(item[1], binding.nodes, binding.sources));
    }
  }
  bool keyboard = false;
  {
    std::lock_guard lock(mutex_);
    if (const auto previous = bindings_.find(tag); previous != bindings_.end()) {
      for (const auto source : previous->second.sources) {
        dependents_[source].erase(tag);
      }
    }
    for (const auto source : binding.sources) {
      dependents_[source].insert(tag);
      keyboard = keyboard || (source >> 8) == kKeyboardSource;
    }
    bindings_[tag] = std::move(binding);
  }
  if (keyboard) {
    markKeyboard();
  }
}

void LoomSources::markKeyboard() {
  {
    std::lock_guard lock(mutex_);
    if (keyboardTracked_) {
      return;
    }
    keyboardTracked_ = true;
  }
  if (auto tracker = copyHook(keyboardHook())) {
    tracker(true);
  }
}

bool LoomSources::owns(Tag tag, LoomPropKey key) const {
  if (!used()) {
    return false;
  }
  std::lock_guard lock(mutex_);
  const auto found = bindings_.find(tag);
  if (key == LoomKey::Transform) {
    return stickies_.count(tag) != 0 || (found != bindings_.end() && !found->second.transform.empty());
  }
  if (found == bindings_.end()) {
    return false;
  }
  for (const auto& [bound, index] : found->second.props) {
    if (bound == key) {
      return true;
    }
  }
  return false;
}

bool LoomSources::keyboardUsed() {
  std::lock_guard lock(mutex_);
  return keyboardTracked_;
}

void LoomSources::unbind(Tag tag) {
  std::lock_guard lock(mutex_);
  const auto found = bindings_.find(tag);
  if (found == bindings_.end()) {
    return;
  }
  for (const auto source : found->second.sources) {
    dependents_[source].erase(tag);
  }
  bindings_.erase(found);
}

void LoomSources::dropTag(Tag tag) {
  if (!used()) {
    return;
  }
  unbind(tag);
  clearSticky(tag);
  detach(tag);
  std::lock_guard lock(mutex_);
  scrollOffsets_.erase(tag);
}

void LoomSources::setSticky(Tag tag, const StickyGeometry& geometry) {
  used_.store(true, std::memory_order_relaxed);
  {
    std::lock_guard lock(mutex_);
    auto& sticky = stickies_[tag];
    if (sticky.geometry == geometry && sticky.geometry.scrollTag != 0) {
      return;
    }
    if (sticky.geometry.scrollTag != geometry.scrollTag) {
      stickiesByScroll_[sticky.geometry.scrollTag].erase(tag);
      stickiesByScroll_[geometry.scrollTag].insert(tag);
    }
    sticky.geometry = geometry;
    dirtySticky_.insert(tag);
  }
  stickyDirty_.store(true, std::memory_order_release);
}

void LoomSources::flushSticky() {
  if (!stickyDirty_.exchange(false, std::memory_order_acq_rel)) {
    return;
  }
  Frame frame;
  std::vector<std::pair<Tag, bool>> stuckChanges;
  {
    std::lock_guard lock(mutex_);
    frame.reserve(dirtySticky_.size());
    for (const Tag tag : dirtySticky_) {
      const auto found = stickies_.find(tag);
      if (found == stickies_.end()) {
        continue;
      }
      auto& sticky = found->second;
      sticky.translate = stickyTranslate(sticky);
      const bool stuck = sticky.translate != 0;
      if (stuck != sticky.stuck) {
        sticky.stuck = stuck;
        stuckChanges.emplace_back(tag, stuck);
      }
      // Always written: the batch may have reset the view's transform to its committed one.
      frame.emplace_back(tag, paintOf(tag));
    }
    dirtySticky_.clear();
  }
  if (!frame.empty()) {
    if (auto applier = copyHook(applierHook())) {
      applier(std::move(frame), true);
    }
  }
  if (!stuckChanges.empty()) {
    if (auto reporter = copyHook(stuckHook())) {
      for (const auto& [tag, stuck] : stuckChanges) {
        reporter(tag, stuck);
      }
    }
  }
}

void LoomSources::clearSticky(Tag tag) {
  std::lock_guard lock(mutex_);
  const auto found = stickies_.find(tag);
  if (found == stickies_.end()) {
    return;
  }
  stickiesByScroll_[found->second.geometry.scrollTag].erase(tag);
  stickies_.erase(found);
  dirtySticky_.erase(tag);
}

double LoomSources::stickyTranslate(const Sticky& sticky) const {
  const auto& g = sticky.geometry;
  const auto offset = scrollOffsets_.find(g.scrollTag);
  const double scroll = offset == scrollOffsets_.end() ? 0 : (g.vertical ? offset->second.second : offset->second.first);
  double translate = 0;
  if (g.inset) {
    // Pinned to the viewport's start, never past the end of its parent.
    const double pinned = scroll + *g.inset - g.start;
    translate = std::clamp(pinned, 0.0, std::max(0.0, g.parentEnd - (g.start + g.size)));
  } else if (g.endInset) {
    const double pinned = scroll + g.viewport - *g.endInset - (g.start + g.size);
    translate = std::clamp(pinned, std::min(0.0, g.parentStart - g.start), 0.0);
  }
  return translate;
}

LoomProps LoomSources::paintOf(Tag tag) const {
  LoomProps props;
  folly::dynamic transform = folly::dynamic::array();
  if (const auto sticky = stickies_.find(tag); sticky != stickies_.end()) {
    transform.push_back(
        folly::dynamic::object(sticky->second.geometry.vertical ? "translateY" : "translateX", sticky->second.translate));
  }
  if (const auto found = bindings_.find(tag); found != bindings_.end()) {
    const auto& binding = found->second;
    for (const auto& [key, index] : binding.props) {
      const double value = evaluate(binding.nodes, index);
      props.set(key, binding.nodes[index].color ? LoomValue(static_cast<int64_t>(value)) : LoomValue(value));
    }
    for (const auto& [name, index] : binding.transform) {
      const double value = evaluate(binding.nodes, index);
      if (name == "rotate" || name == "rotateZ") {
        transform.push_back(folly::dynamic::object(name, std::to_string(value) + "deg"));
      } else {
        transform.push_back(folly::dynamic::object(name, value));
      }
    }
  }
  if (!transform.empty()) {
    props.set(LoomKey::Transform, LoomValue::fromDynamic(transform, true));
  }
  return props;
}

void LoomSources::update(const std::vector<uint64_t>& keys, Tag scrollTag, bool onUIThread) {
  Frame frame;
  std::vector<std::pair<Tag, bool>> stuckChanges;
  {
    std::lock_guard lock(mutex_);
    std::unordered_set<Tag> tags;
    for (const auto key : keys) {
      if (const auto found = dependents_.find(key); found != dependents_.end()) {
        tags.insert(found->second.begin(), found->second.end());
      }
    }
    if (scrollTag != 0) {
      if (const auto found = stickiesByScroll_.find(scrollTag); found != stickiesByScroll_.end()) {
        for (const Tag tag : found->second) {
          auto& sticky = stickies_[tag];
          const double translate = stickyTranslate(sticky);
          const bool stuck = translate != 0;
          if (stuck != sticky.stuck) {
            sticky.stuck = stuck;
            stuckChanges.emplace_back(tag, stuck);
          }
          if (translate != sticky.translate || !onUIThread) {
            sticky.translate = translate;
            tags.insert(tag);
          }
        }
      }
    }
    frame.reserve(tags.size());
    for (const Tag tag : tags) {
      auto props = paintOf(tag);
      if (!props.empty()) {
        frame.emplace_back(tag, std::move(props));
      }
    }
  }
  if (!frame.empty()) {
    if (auto applier = copyHook(applierHook())) {
      applier(std::move(frame), onUIThread);
    }
  }
  if (!stuckChanges.empty()) {
    if (auto reporter = copyHook(stuckHook())) {
      for (const auto& [tag, stuck] : stuckChanges) {
        reporter(tag, stuck);
      }
    }
  }
}

void LoomSources::scrolled(Tag scrollTag, double x, double y) {
  if (!used()) {
    return;
  }
  std::vector<uint64_t> keys;
  {
    std::lock_guard lock(mutex_);
    const auto producer = producers_.find(scrollTag);
    const bool source = producer != producers_.end() && producer->second.second == Kind::Scroll;
    const auto stickies = stickiesByScroll_.find(scrollTag);
    const bool sticky = stickies != stickiesByScroll_.end() && !stickies->second.empty();
    if (!source && !sticky) {
      return; // neither a source nor holding a sticky view
    }
    scrollOffsets_[scrollTag] = {x, y};
    if (source) {
      const auto id = producer->second.first;
      values_[keyOf(id, 0)] = x;
      values_[keyOf(id, 1)] = y;
      keys = {keyOf(id, 0), keyOf(id, 1)};
    }
  }
  update(keys, scrollTag, true);
}

void LoomSources::setValue(uint32_t sourceId, uint8_t channel, double value) {
  if (!used()) {
    return;
  }
  const auto key = keyOf(sourceId, channel);
  {
    std::lock_guard lock(mutex_);
    auto& stored = values_[key];
    if (stored == value) {
      return;
    }
    stored = value;
  }
  update({key}, 0, true);
}

void LoomSources::setSafeArea(double top, double right, double bottom, double left) {
  const double values[4] = {top, right, bottom, left};
  std::vector<uint64_t> keys;
  {
    std::lock_guard lock(mutex_);
    for (uint8_t channel = 0; channel < 4; channel++) {
      auto& stored = values_[keyOf(kEnvSource, channel)];
      if (stored != values[channel]) {
        stored = values[channel];
        keys.push_back(keyOf(kEnvSource, channel));
      }
    }
  }
  if (!keys.empty() && used()) {
    update(keys, 0, true);
  }
}

namespace {
LoomSources::SpringDriver& springDriver() {
  static LoomSources::SpringDriver driver;
  return driver;
}

double nearest(const std::vector<double>& points, double value) {
  if (points.empty()) {
    return 0;
  }
  double best = points.front();
  for (const double point : points) {
    if (std::fabs(point - value) < std::fabs(best - value)) {
      best = point;
    }
  }
  return best;
}
} // namespace

void LoomSources::setSpringDriver(SpringDriver driver) {
  springDriver() = std::move(driver);
}

void LoomSources::setRelease(uint32_t sourceId, Release release) {
  std::lock_guard lock(mutex_);
  springs_[sourceId].release = std::move(release);
}

void LoomSources::panned(Tag tag, double x, double y, bool active, double vx, double vy) {
  if (!used()) {
    return;
  }
  std::vector<uint64_t> keys;
  bool startSpring = false;
  {
    std::lock_guard lock(mutex_);
    const auto producer = producers_.find(tag);
    if (producer == producers_.end() || producer->second.second != Kind::Pan) {
      return;
    }
    const auto id = producer->second.first;
    double outX = x;
    double outY = y;
    if (auto found = springs_.find(id); found != springs_.end()) {
      auto& spring = found->second;
      if (active) {
        if (!spring.dragging) {
          // A finger lands: the drag continues from where the view is (a running spring stops there).
          spring.dragging = true;
          spring.grabX = spring.x;
          spring.grabY = spring.y;
          spring.running = false;
        }
        outX = spring.grabX + x;
        outY = spring.grabY + y;
        spring.x = outX;
        spring.y = outY;
      } else {
        spring.dragging = false;
        // Released: spring from where the finger left, at its speed, to the snap point it was heading for.
        constexpr double kProjection = 0.2;
        spring.vx = vx;
        spring.vy = vy;
        spring.tx = nearest(spring.release.snapX, spring.x + vx * kProjection);
        spring.ty = nearest(spring.release.snapY, spring.y + vy * kProjection);
        spring.running = true;
        startSpring = true;
        outX = spring.x;
        outY = spring.y;
      }
    }
    values_[keyOf(id, 0)] = outX;
    values_[keyOf(id, 1)] = outY;
    values_[keyOf(id, 2)] = active ? 1 : 0;
    keys = {keyOf(id, 0), keyOf(id, 1), keyOf(id, 2)};
  }
  update(keys, 0, true);
  if (startSpring && springDriver()) {
    springDriver()();
  }
}

bool LoomSources::stepSprings(double dt) {
  std::vector<uint64_t> keys;
  bool running = false;
  {
    std::lock_guard lock(mutex_);
    dt = std::clamp(dt, 0.0, 0.05);
    for (auto& [id, spring] : springs_) {
      if (!spring.running) {
        continue;
      }
      const auto& r = spring.release;
      // Semi-implicit Euler in small steps: stable for stiff springs at 60 or 120 Hz.
      constexpr int kSteps = 8;
      const double h = dt / kSteps;
      for (int i = 0; i < kSteps; i++) {
        spring.vx += (-r.stiffness * (spring.x - spring.tx) - r.damping * spring.vx) / r.mass * h;
        spring.vy += (-r.stiffness * (spring.y - spring.ty) - r.damping * spring.vy) / r.mass * h;
        spring.x += spring.vx * h;
        spring.y += spring.vy * h;
      }
      if (std::fabs(spring.x - spring.tx) < 0.1 && std::fabs(spring.y - spring.ty) < 0.1 &&
          std::fabs(spring.vx) < 1 && std::fabs(spring.vy) < 1) {
        spring.x = spring.tx;
        spring.y = spring.ty;
        spring.running = false;
      } else {
        running = true;
      }
      values_[keyOf(id, 0)] = spring.x;
      values_[keyOf(id, 1)] = spring.y;
      keys.push_back(keyOf(id, 0));
      keys.push_back(keyOf(id, 1));
    }
  }
  if (!keys.empty()) {
    update(keys, 0, true);
  }
  return running;
}

namespace loom_sources {
void scrolled(Tag scrollTag, double x, double y) {
  LoomSources::shared().scrolled(scrollTag, x, y);
}
void panned(Tag tag, double x, double y, bool active, double vx, double vy) {
  LoomSources::shared().panned(tag, x, y, active, vx, vy);
}
void keyboard(double height, double progress) {
  auto& sources = LoomSources::shared();
  sources.setValue(LoomSources::kKeyboardSource, 0, height);
  sources.setValue(LoomSources::kKeyboardSource, 1, progress);
  auto env = loom_style_math::Env::current();
  env.keyboard = height;
  loom_style_math::Env::set(env);
}
} // namespace loom_sources

} // namespace facebook::react
