/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Loom's native API for libraries (LOOM_API_VERSION 4).
 *
 * With `LOOM_RENDERER` defined, a library talks to Loom directly instead of going through the Fabric
 * compatibility layer (which stays as the fallback for libraries that have not adopted this API).
 *
 *   #if __has_include(<react/renderer/LoomConfig.h>)
 *   #include <react/renderer/LoomConfig.h>
 *   #endif
 *   #if defined(LOOM_RENDERER) && LOOM_RENDERER
 *   #include <react/loom/Loom.h>
 *   static_assert(LOOM_API_VERSION >= 3, "needs Loom API 3");   // 4 for Source, SourceKind, Expression and Binding
 *   // ... facebook::react::loom::Runtime ...
 *   #else
 *   // ... Fabric ...
 *   #endif
 *
 * Concepts. A surface is one root: it owns a node tree, a Yoga tree and a mount queue. A node is a
 * retained, mutable node identified by its `Tag`; a library holding a Tag writes props to the node and
 * Loom schedules layout only if a prop affects layout (nothing is cloned or committed). A frame is the
 * layout result of a surface, applied to the views on the UI thread as one batch.
 *
 * Instances. A `Runtime` belongs to one React instance (one JS runtime). Tags are only unique within
 * an instance; every call is answered by that instance alone.
 *
 * Reads. `latest()` never blocks, on any thread: it answers from the latest computed commit, and
 * returns nullopt for everything while a commit is being computed at that instant (try again next
 * frame). `synced()` first waits until every commit submitted before the call has been applied, so the
 * JS thread reads its own writes. On the UI thread it returns nullopt (use `latest()`), except with
 * `loom.js=main`, where the UI thread is the JS thread and applies the pending commits itself first.
 * Inside an `onLayoutCommitted` listener both read the commit being reported, at once.
 *
 * Threading. JS thread: `Runtime::from(jsi::Runtime&)`. Any thread: `latest()` reads, `updateProps`,
 * `updateAnimatedProps`, `updateNativeProps`, subscriptions. `synced()`: the JS thread, or any thread
 * but the UI thread (with `loom.js=main` the JS thread is the UI thread). UI thread: `onFrameApplied` and
 * `beforeNextFrame` callbacks. Commit thread (the JS thread, or the Loom worker when it runs):
 * `onLayoutCommitted` callbacks; do not touch views there. With `loom.js=main` those threads are the
 * same thread and the rules above still hold; do not assume they differ.
 *
 * Props. Every prop write and read has two forms. `folly::dynamic` is React Native's: convenient, and
 * converted at the boundary (a map of strings per call). `loom::Props` is Loom's own form, the one its
 * renderer, lanes and platform hosts use end to end: a sorted list of (key id, value), shared and
 * copy-on-write, so passing one costs a reference count and nothing is converted on any lane. Use it on
 * hot paths (every frame, every list cell):
 *
 *   using namespace facebook::react::loom;
 *   Props props;
 *   props.set(Key::Opacity, 0.5);                                // fixed keys: compile-time ids
 *   props.set(PropKeys::idOf("myCustomProp"), "on");             // any name: look the id up once, keep it
 *   auto* transform = new PropTransform();
 *   transform->operations.push_back({PropTransform::Op::TranslateX, PropTransform::Unit::Number, 0, 12});
 *   props.set(Key::Transform, PropValue::adopt(transform));
 *   runtime.updateAnimatedProps(surfaceId, tag, props);
 *
 * A key's value takes the form the same JS prop takes (numbers, strings such as "50%" or "auto", colors
 * as processed ints, objects, arrays, a parsed transform), and `style` is never nested: its keys are
 * top-level, as `Props::hoisted` makes them from a React props object. A null value resets the prop.
 * An animation that writes the same keys every frame can keep its `Props` and overwrite the values
 * (`mutableEntries()`, or `assignValues`): once the frame that carried them is done the list is the
 * caller's alone again and no allocation happens.
 *
 * Value types are React Native's own (`Tag`, `SurfaceId`, `LayoutMetrics`, `Size`, `folly::dynamic`)
 * and Loom's props (`Props`). No ShadowNode, ShadowTree, ShadowNodeFamily or MountingCoordinator appears
 * in this API.
 *
 * Native values (API 4). `Source` and `Expression` are the two halves of Loom's native values, for a library:
 *
 *   // Produce: publish numbers; an app binds any prop to them from JavaScript, with no JavaScript per frame.
 *   auto yaw = loom::Source::create("acme.scene.yaw", 1);
 *   yaw.set(0, 0.35);                                  // any thread; cheap when nothing reads it
 *
 *   // Consume: evaluate a native value's expression (`toSpec(value)` in JavaScript) on your own frame loop.
 *   auto expression = loom::Expression::compile(spec); // nullopt when the spec is malformed
 *   double now = expression->value();                  // any thread
 *
 * Sources are process-wide and found by name, so name them `vendor.library.thing`. Neither needs a `Runtime`.
 */

#pragma once

#if __has_include(<react/renderer/LoomConfig.h>)
#include <react/renderer/LoomConfig.h>
#endif

#if !defined(LOOM_RENDERER) || !LOOM_RENDERER
#error "<react/loom/Loom.h> needs the Loom renderer: guard the include with `#if defined(LOOM_RENDERER) && LOOM_RENDERER`."
#endif

#include <chrono>
#include <functional>
#include <initializer_list>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include <folly/dynamic.h>
#include <jsi/jsi.h>
#include <react/renderer/animationbackend/AnimatedProps.h>
#include <react/renderer/core/LayoutMetrics.h>
#include <react/renderer/core/ReactPrimitives.h>
#include <react/renderer/core/StateUpdate.h>
#include <react/renderer/graphics/Size.h>
#include <react/renderer/loom/props/LoomProps.h>
#include <react/renderer/runtimescheduler/LoomSettings.h>
#include <react/utils/ContextContainer.h>

namespace facebook::react::loom {

/**
 * The typed prop bag of the animation lane: React Native's animated props (opacity, transform, colors,
 * layout props, ...), with no `folly::dynamic` on the per-frame path.
 */
using AnimatedPropBag = facebook::react::AnimatedProps;

/** Loom's typed props (see "Props" above). */
using Props = facebook::react::LoomProps;
/** A prop's key id: fixed for React Native's props (`Key::`), assigned once per process for others. */
using PropKey = facebook::react::LoomPropKey;
/** A prop value (16 bytes; strings, objects, arrays and transforms are shared, never copied). */
using PropValue = facebook::react::LoomValue;
/** A parsed transform: ops with units, and matrices. */
using PropTransform = facebook::react::LoomTransform;
/** Key ids by name (`idOf`, any thread, lock-free once the name is known) and names by id (`nameOf`). */
using PropKeys = facebook::react::LoomPropKeys;
/** The fixed key ids of React Native's props (`Key::Opacity`, `Key::Transform`, `Key::Width`, ...). */
namespace Key = facebook::react::LoomKey;

/**
 * A size the host measured natively (a native view tree laid out on the UI thread, for instance).
 * Loom keeps it on the node, apart from the style and from React's props: a React commit that carries
 * the same key does not replace it. An axis that is set replaces that axis of the style; an axis that
 * is not set falls back to the style. Sizes are in DIP.
 */
struct MeasuredSize {
  std::optional<float> width;
  std::optional<float> height;
  std::optional<float> minWidth;
};

/** What `onFrameApplied` reports. */
struct FrameInfo {
  SurfaceId surfaceId{0};
  /** When the frame's batch was applied. */
  std::chrono::steady_clock::time_point frameTime;
  /** Tags the commits since the previous applied frame of this surface changed (may be empty). */
  std::vector<Tag> changed;
};

/** RAII handle of a subscription: destroying it (or `cancel()`) unsubscribes. Movable. */
class Subscription {
 public:
  Subscription() = default;
  explicit Subscription(std::function<void()> cancel) : cancel_(std::move(cancel)) {}
  Subscription(Subscription&& other) noexcept : cancel_(std::move(other.cancel_)) {
    other.cancel_ = nullptr;
  }
  Subscription& operator=(Subscription&& other) noexcept {
    if (this != &other) {
      cancel();
      cancel_ = std::move(other.cancel_);
      other.cancel_ = nullptr;
    }
    return *this;
  }
  Subscription(const Subscription&) = delete;
  Subscription& operator=(const Subscription&) = delete;
  ~Subscription() {
    cancel();
  }
  void cancel() {
    if (cancel_) {
      auto cancel = std::move(cancel_);
      cancel_ = nullptr;
      cancel();
    }
  }

 private:
  std::function<void()> cancel_;
};

namespace internal {
struct Instance;
/** Exported entry points behind the inline `Runtime::from`, with the caller's compiled API version. */
std::shared_ptr<Instance> instanceFrom(jsi::Runtime& runtime, int libraryApiVersion);
std::shared_ptr<Instance> instanceFrom(const ContextContainer& contextContainer, int libraryApiVersion);
/** Exported entry points behind `Source`, `SourceKind`, `Expression` and `Binding`. */
struct SourceInfo {
  uint32_t id{0};
  uint8_t channels{0};
};
struct SettleSpec {
  double to{0};
  double velocity{0};
  double stiffness{170};
  double damping{26};
  double mass{1};
  std::vector<double> snap;
};
SourceInfo sourceCreate(const std::string& name, uint8_t channels);
bool sourceFind(const std::string& name, SourceInfo& out);
void sourcePublish(uint32_t id, uint8_t channel, double value);
void sourcePublishAll(uint32_t id, const double* values, size_t count);
double sourceRead(uint32_t id, uint8_t channel);
void sourceSettle(uint32_t id, uint8_t channel, const SettleSpec& spec);
void sourceHalt(uint32_t id, uint8_t channel);
uint64_t sourceDemand(uint32_t id, std::function<void(bool)> hook, bool onUIThread);
void sourceDemandCancel(uint64_t token);
/** Returns a token for `kindCancel`, or 0 when the name is not allowed (`loom.` is Loom's own). */
uint64_t kindDefine(
    const std::string& name,
    uint8_t channels,
    std::function<void(Tag, SourceInfo)> attach,
    std::function<void(Tag)> detach,
    bool onUIThread);
void kindCancel(uint64_t token);
std::shared_ptr<void> expressionCompile(const folly::dynamic& spec);
double expressionValue(const std::shared_ptr<void>& compiled);
std::vector<std::pair<uint32_t, uint8_t>> expressionInputs(const std::shared_ptr<void>& compiled);
folly::dynamic expressionSpec(const std::shared_ptr<void>& compiled);
uint32_t expressionObserve(const std::shared_ptr<void>& compiled, std::function<void(double)> callback, bool onUIThread);
void expressionUnobserve(uint32_t id);
bool bindingCreate(Tag tag, const folly::dynamic& spec, uint64_t& owner);
void bindingRelease(Tag tag, uint64_t owner);
} // namespace internal

class Runtime;

/**
 * Node reads of one instance, in one mode (`Runtime::latest()` or `Runtime::synced()`). Every read
 * returns nullopt when it cannot be answered: no such surface or node, a commit computing right now
 * (`latest`), or a `synced` read on the UI thread.
 */
class Reads {
 public:
  /**
   * The surface of this instance whose tree has a node with `tag`, in this mode: from `synced()` it
   * includes nodes the caller's own commits just created (not mounted yet).
   */
  std::optional<SurfaceId> surfaceOf(Tag tag) const;
  /** The surface's layout size in DIP. */
  std::optional<Size> surfaceSize(SurfaceId surfaceId) const;
  std::optional<bool> hasNode(SurfaceId surfaceId, Tag tag) const;
  /** The node's merged props. */
  std::optional<folly::dynamic> props(SurfaceId surfaceId, Tag tag) const;
  /** The node's props in Loom's form, shared (no copy, no conversion). `style` is hoisted. (API 3) */
  std::optional<Props> typedProps(SurfaceId surfaceId, Tag tag) const;
  /** The node's frame in its parent. */
  std::optional<LayoutMetrics> layout(SurfaceId surfaceId, Tag tag) const;
  /** The node's frame relative to `ancestor` (nullopt: the surface root). Nullopt when `ancestor` is not one. */
  std::optional<LayoutMetrics> layoutRelativeTo(SurfaceId surfaceId, Tag tag, std::optional<Tag> ancestor) const;
  std::optional<std::string> componentName(SurfaceId surfaceId, Tag tag) const;
  std::optional<std::vector<Tag>> children(SurfaceId surfaceId, Tag tag) const;
  std::optional<Tag> parent(SurfaceId surfaceId, Tag tag) const;

 private:
  friend class Runtime;
  Reads(std::shared_ptr<internal::Instance> instance, bool synced)
      : instance_(std::move(instance)), synced_(synced) {}
  std::shared_ptr<internal::Instance> instance_;
  bool synced_;
};

/**
 * Handle to the Loom renderer of one React instance. Cheap to copy; safe to hold on any thread. Calls
 * on a handle whose instance was torn down do nothing and return nullopt.
 */
class Runtime {
 public:
  /** From the JS runtime (JS thread). Nullopt when the app does not run the Loom renderer. */
  static std::optional<Runtime> from(jsi::Runtime& runtime) {
    return wrap(internal::instanceFrom(runtime, LOOM_API_VERSION));
  }
  /** From the instance's ContextContainer (any thread), e.g. in a TurboModule provider. */
  static std::optional<Runtime> from(const ContextContainer& contextContainer) {
    return wrap(internal::instanceFrom(contextContainer, LOOM_API_VERSION));
  }

  // ---- Surfaces ----------------------------------------------------------------------------------
  /** Calls `visit` for every running surface of this instance. Any thread. */
  void forEachSurface(const std::function<void(SurfaceId)>& visit) const;
  /**
   * The surface of this instance on which a node with `tag` is mounted (on screen). Any thread, never
   * blocks. A node the JS thread just created is not mounted yet: use `synced().surfaceOf(tag)`.
   */
  std::optional<SurfaceId> surfaceOf(Tag tag) const;

  // ---- Reads ---------------------------------------------------------------------------------------
  /** Never blocks; any thread. See "Reads" above. */
  Reads latest() const {
    return Reads(instance_, /*synced=*/false);
  }
  /** Waits for the caller's submitted commits; never on the UI thread. See "Reads" above. */
  Reads synced() const {
    return Reads(instance_, /*synced=*/true);
  }

  // ---- Prop writes: the three lanes ----------------------------------------------------------------
  /** JS lane, any thread: the same as a React commit of those props; layout runs if a prop needs it. */
  void updateProps(SurfaceId surfaceId, Tag tag, folly::dynamic props) const;
  /** `updateProps` with typed props: nothing is converted. (API 3) */
  void updateProps(SurfaceId surfaceId, Tag tag, Props props) const;
  /**
   * Animation lane, any thread: not committed, no JS work. Coalesced into the frame; a layout prop in the
   * bag makes Loom lay the node out, a paint-only bag is written to the view directly.
   */
  void updateAnimatedProps(SurfaceId surfaceId, Tag tag, AnimatedPropBag props) const;
  /**
   * `updateAnimatedProps` with typed props: nothing is converted, the cheapest way to animate a view from
   * native code. (API 3) A bag's `loomProps` member is taken the same way, for a library that already
   * builds a bag.
   */
  void updateAnimatedProps(SurfaceId surfaceId, Tag tag, Props props) const;
  /**
   * A whole animation frame of one surface: every view's typed props in one call (the way an animation
   * driver produces them). On the UI thread, paint-only writes to mounted views reach the views in one
   * host call, the same path as React Native's animation backend; any other write takes the animation
   * lane as `updateAnimatedProps` would. The props are shared, not copied: a driver can keep its `Props`
   * per view and write new values into them every frame (they are its alone again once this returns
   * and the frame is applied), so a running animation allocates nothing. (API 3)
   */
  void updateAnimatedFrame(SurfaceId surfaceId, const std::vector<std::pair<Tag, Props>>& frame) const;
  /**
   * Native lane, any thread: paint props are applied to the view and remembered, so the next commit does
   * not undo it. Layout props are applied once (like `updateAnimatedProps`): a later React commit that
   * carries the same key replaces them. For a size that must survive commits use `setMeasuredSize`.
   * Writes of one UI frame are laid out together, in one pass and one batch.
   *
   * Accepted for a mounted node and for one a submitted commit created that is not mounted yet (paint
   * waits for the view; layout is applied at the next layout). Returns false when the surface has no such
   * node, so the caller knows to retry.
   */
  bool updateNativeProps(SurfaceId surfaceId, Tag tag, folly::dynamic props) const;
  /** `updateNativeProps` with typed props: nothing is converted. (API 3) */
  bool updateNativeProps(SurfaceId surfaceId, Tag tag, Props props) const;
  /**
   * Sets the node's host-measured size (see `MeasuredSize`); an empty size clears it. Native lane, any
   * thread, with the same acceptance and the same one-pass-per-frame batching as `updateNativeProps`.
   * Returns false when the surface has no such node.
   */
  bool setMeasuredSize(SurfaceId surfaceId, Tag tag, const MeasuredSize& size) const;
  /**
   * Asks `provider` for the starting size of every node of `componentName` when it is created, from its
   * props, before its first layout (the way a component's adopt() applies a hint under Fabric). Nullopt
   * leaves the style in charge. Called on the commit thread: do not call back into Loom or touch views.
   * Replaces an earlier provider of the same component; destroy the subscription to remove it.
   */
  using MeasuredSizeProvider = std::function<std::optional<MeasuredSize>(const folly::dynamic& props)>;
  Subscription setInitialMeasuredSize(std::string componentName, MeasuredSizeProvider provider) const;
  /**
   * `setInitialMeasuredSize` with the node's props in Loom's form: the provider reads the keys it needs
   * (`props.get(PropKeys::idOf("text"))`) and no props map is built for each created node. (API 3)
   */
  using TypedMeasuredSizeProvider = std::function<std::optional<MeasuredSize>(const Props& props)>;
  Subscription setInitialMeasuredSizeTyped(std::string componentName, TypedMeasuredSizeProvider provider) const;

  // ---- Frames --------------------------------------------------------------------------------------
  using FrameListener = std::function<void(const FrameInfo&)>;
  using CommitListener = std::function<void(SurfaceId, const std::vector<Tag>& changed)>;
  /** `listener` runs on the UI thread right after a frame's batch of this instance was applied. */
  Subscription onFrameApplied(FrameListener listener) const;
  /** `listener` runs on the commit thread when a commit of this instance completed layout. Do not touch views there. */
  Subscription onLayoutCommitted(CommitListener listener) const;
  /** Runs `callback` once on the UI thread just before the next batch of `surfaceId` is applied. */
  void beforeNextFrame(SurfaceId surfaceId, std::function<void()> callback) const;

  // ---- Components with native state (custom component descriptors) -----------------------------------
  /** Delivers a state update to the node's component. False when no node of the surface has that tag. */
  bool updateState(SurfaceId surfaceId, Tag tag, const StateUpdate& update) const;

  // ---- Settings ------------------------------------------------------------------------------------
  /** A Loom setting's value (bool settings are 0 or 1). */
  std::optional<int> setting(LoomSettingId id) const;

 private:
  explicit Runtime(std::shared_ptr<internal::Instance> instance) : instance_(std::move(instance)) {}
  static std::optional<Runtime> wrap(std::shared_ptr<internal::Instance> instance) {
    if (instance == nullptr) {
      return std::nullopt;
    }
    return Runtime(std::move(instance));
  }
  // The only member: the handle's size and layout never change as the API grows.
  std::shared_ptr<internal::Instance> instance_;
};

/**
 * Where a callback runs. `Publisher`: on the thread that changed the value (the UI thread for the platform's own
 * sources), at once. `UI`: on the UI thread, in its next frame, in the order they happened.
 */
enum class Thread { Publisher, UI };

/** How a channel moves by itself once a producer lets go: a spring, in Loom's frame loop. */
struct Settle {
  /** Where it rests, when `snap` is empty. */
  double to{0};
  /** Where it is heading now, in units per second. */
  double velocity{0};
  double stiffness{170};
  double damping{26};
  double mass{1};
  /** Rest points: it settles on the one nearest where `velocity` is taking it. */
  std::vector<double> snap;
};

class Expression;

/**
 * A source of numbers (API 4): `channels` numbers under one name, process-wide. JavaScript gets the same source with
 * `createSource(name, [...channel names])` and binds any prop to a channel (`<Thing speed={source.speed.mul(2)} />`).
 * Other native code reads it with `get`, `observe` or an `Expression`. Cheap to copy, any thread.
 */
class Source {
 public:
  /** The source called `name`, made if it does not exist (an existing one grows to `channels` if it had fewer). */
  static Source create(const std::string& name, uint8_t channels) {
    return Source(internal::sourceCreate(name, channels));
  }
  /** The source called `name` when JavaScript or another library made it. */
  static std::optional<Source> find(const std::string& name) {
    internal::SourceInfo info;
    if (!internal::sourceFind(name, info)) {
      return std::nullopt;
    }
    return Source(info);
  }

  uint32_t id() const {
    return info_.id;
  }
  uint8_t channels() const {
    return info_.channels;
  }
  /** Publishes a channel's value, from any thread. Views and props that read it follow in the next frame. Stops a `settle`. */
  void set(uint8_t channel, double value) const {
    internal::sourcePublish(info_.id, channel, value);
  }
  /** Publishes the first channels in one update. */
  void set(std::initializer_list<double> values) const {
    internal::sourcePublishAll(info_.id, values.begin(), values.size());
  }
  /** A channel's current value (0 before anything published it). */
  double get(uint8_t channel) const {
    return internal::sourceRead(info_.id, channel);
  }
  /** Lets Loom's frame loop move a channel from its value now to a rest point, as a spring, until it settles. */
  void settle(uint8_t channel, const Settle& motion) const {
    internal::sourceSettle(info_.id, channel, {motion.to, motion.velocity, motion.stiffness, motion.damping, motion.mass, motion.snap});
  }
  /** Stops a settling channel where it is. */
  void halt(uint8_t channel) const {
    internal::sourceHalt(info_.id, channel);
  }
  /**
   * `hook(true)` when something starts reading this source (a bound prop, an observer, a compiled expression) and
   * `hook(false)` when nothing does: run a sensor or a decoder only while it is wanted. Called at once when it is
   * wanted already. Runs on `thread`.
   */
  Subscription onDemand(std::function<void(bool wanted)> hook, Thread thread = Thread::Publisher) const {
    const auto token = internal::sourceDemand(info_.id, std::move(hook), thread == Thread::UI);
    return Subscription([token] { internal::sourceDemandCancel(token); });
  }
  /** `callback(value)` on `thread` whenever the channel changes. */
  inline Subscription observe(uint8_t channel, std::function<void(double)> callback, Thread thread = Thread::Publisher) const;

 private:
  friend class SourceKind;
  explicit Source(internal::SourceInfo info) : info_(info) {}
  internal::SourceInfo info_;
};

/** What a kind of per-view source does when a view starts or stops producing it. */
struct KindHooks {
  /** A view `tag` produces `source`. Publish into it. */
  std::function<void(Tag tag, Source source)> attach;
  /** The view stopped producing it, or was deleted. */
  std::function<void(Tag tag)> detach;
  /** Where the hooks run: `Publisher` is the JavaScript thread, `UI` the UI thread (where you can touch the view). */
  Thread thread{Thread::Publisher};
};

/**
 * A kind of source each view can produce (API 4), like a scroll view's offset or a view's pan: JavaScript defines
 * the kind with `defineSourceKind(name, {channels, prop})` and passes one of its sources in a view's `prop`; the
 * library's native side gets `attach(tag, source)` and publishes into it for as long as the view produces it. Loom's
 * scroll, pan, gesture and pointer sources are kinds defined this way.
 */
class SourceKind {
 public:
  /**
   * Defines `name` (`vendor.library.kind`; `loom.` is Loom's own) with `channels` channels. Keep the subscription for
   * as long as the library wants the hooks.
   */
  static Subscription define(const std::string& name, uint8_t channels, KindHooks hooks) {
    auto attach = hooks.attach;
    auto detach = hooks.detach;
    const auto token = internal::kindDefine(
        name,
        channels,
        [attach](Tag tag, internal::SourceInfo info) {
          if (attach) {
            attach(tag, Source(info));
          }
        },
        [detach](Tag tag) {
          if (detach) {
            detach(tag);
          }
        },
        hooks.thread == Thread::UI);
    return Subscription([token] { internal::kindCancel(token); });
  }
};

/**
 * A native value's expression, compiled once (API 4). JavaScript turns a native value into its spec with
 * `toSpec(value)` and hands it to the library, which compiles it here, then reads `value()` on its own frame loop,
 * observes it, or binds a view's props to it. A `timing` or `spring` in the expression gives its target when read:
 * a reader has no Loom frame to follow it over. A spec from a newer version, or with a node this version does not
 * know, does not compile. Cheap to copy; while one is alive the sources it reads count as wanted.
 */
class Expression {
 public:
  /** Nullopt when `spec` is not a valid expression. */
  static std::optional<Expression> compile(const folly::dynamic& spec) {
    auto compiled = internal::expressionCompile(spec);
    if (compiled == nullptr) {
      return std::nullopt;
    }
    return Expression(std::move(compiled));
  }
  /** The value now, from any thread. */
  double value() const {
    return internal::expressionValue(compiled_);
  }
  /** The `(source id, channel)` pairs it reads. */
  std::vector<std::pair<uint32_t, uint8_t>> inputs() const {
    return internal::expressionInputs(compiled_);
  }
  /** The expression as data (without the version wrapper). */
  folly::dynamic spec() const {
    return internal::expressionSpec(compiled_);
  }
  /** `callback(value)` on `thread` whenever the value changes. */
  Subscription observe(std::function<void(double)> callback, Thread thread = Thread::Publisher) const {
    const auto id = internal::expressionObserve(compiled_, std::move(callback), thread == Thread::UI);
    return Subscription([id] { internal::expressionUnobserve(id); });
  }

 private:
  explicit Expression(std::shared_ptr<void> compiled) : compiled_(std::move(compiled)) {}
  std::shared_ptr<void> compiled_;
};

inline Subscription Source::observe(uint8_t channel, std::function<void(double)> callback, Thread thread) const {
  const auto expression = Expression::compile(folly::dynamic::array("source", info_.id, channel));
  return expression->observe(std::move(callback), thread);
}

/**
 * Binds a view's props to expressions (API 4), so Loom writes them natively every time an input changes: paint keys
 * (`opacity`, colors) in the UI frame, layout lengths and any other prop of any view through a props patch,
 * `transform` operations in the same frame. A view can have several bindings, JavaScript's style bindings and each
 * `Binding` among them, and they work together. For a prop two of them bind, the most recently created wins; when it
 * is destroyed the next one takes the prop over at once. `transform` operations merge by name the same way (all of one
 * binding's operations stay, in order). Destroying the handle removes only this binding; the view's deletion ends all.
 */
class Binding {
 public:
  using Entries = std::vector<std::pair<std::string, Expression>>;
  /** Nullopt when a transform operation cannot take an expression. */
  static std::optional<Binding> bind(Tag tag, const Entries& props, const Entries& transform = {}) {
    folly::dynamic spec = folly::dynamic::object("props", folly::dynamic::object());
    for (const auto& [name, expression] : props) {
      spec["props"][name] = expression.spec();
    }
    folly::dynamic operations = folly::dynamic::array();
    for (const auto& [name, expression] : transform) {
      operations.push_back(folly::dynamic::array(name, expression.spec()));
    }
    spec["transform"] = std::move(operations);
    uint64_t owner = 0;
    if (!internal::bindingCreate(tag, spec, owner)) {
      return std::nullopt;
    }
    return Binding(tag, owner);
  }
  Binding(Binding&& other) noexcept : tag_(other.tag_), owner_(other.owner_), active_(other.active_) {
    other.active_ = false;
  }
  Binding& operator=(Binding&& other) noexcept {
    if (this != &other) {
      release();
      tag_ = other.tag_;
      owner_ = other.owner_;
      active_ = other.active_;
      other.active_ = false;
    }
    return *this;
  }
  Binding(const Binding&) = delete;
  Binding& operator=(const Binding&) = delete;
  ~Binding() {
    release();
  }

 private:
  Binding(Tag tag, uint64_t owner) : tag_(tag), owner_(owner) {}
  void release() {
    if (active_) {
      active_ = false;
      internal::bindingRelease(tag_, owner_);
    }
  }
  Tag tag_{0};
  uint64_t owner_{0};
  bool active_{true};
};

} // namespace facebook::react::loom
