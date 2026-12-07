/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#pragma once

#include <react/renderer/core/ReactPrimitives.h>
#include <react/renderer/loom/props/LoomProps.h>

#include <folly/dynamic.h>

#include <array>
#include <atomic>
#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

namespace facebook::react {

/**
 * Native signal sources: values produced on the UI thread (a scroll offset, a pan translation, the keyboard height)
 * and the styles computed from them, written to the views in the same UI frame without JavaScript or a commit.
 *
 * JavaScript binds a view's paint keys (`opacity`, transform operations) to expressions over sources
 * (`scroll.y.interpolate([0, 100], [1, 0])`); the platform reports source changes (`scrolled`, `setValue`) and each
 * bound view's new paint is evaluated and applied at once. `position: 'sticky'` views use the same path: the renderer
 * hands over their laid-out geometry after each commit, and the scroll offset of their scroll view pins them.
 *
 * Process-wide, any thread. With nothing bound every producer call is one relaxed load.
 */
class LoomSources {
  friend class LoomPaint;
  friend struct LoomPaintAccess;

 public:
  enum class Kind : uint8_t { Scroll = 1, Pan = 2, Gesture = 3, Pointer = 4 };
  /** A gesture source's channels: scale - 1, rotation in degrees, the focal point, and 1 while a finger is down. */
  enum GestureChannel : uint8_t {
    kGestureScale = 0,
    kGestureRotation,
    kGestureFocalX,
    kGestureFocalY,
    kGesturePressed,
    kGestureFingers
  };

  /** The keyboard: a global source (channel 0 height in points, 1 progress 0..1 of the final height). */
  static constexpr uint32_t kKeyboardSource = 1;
  /** The window's safe area: a global source (channels 0..3 top, right, bottom, left), stored even before use. */
  static constexpr uint32_t kEnvSource = 2;

  /** Where a sticky view sits in its scroll view's content, laid out (no transform, no scroll). */
  struct StickyGeometry {
    Tag scrollTag{0};
    bool vertical{true};
    /** The view's start and size along the scroll axis, in content coordinates. */
    double start{0};
    double size{0};
    /** Its parent's content box along the axis: the view stays inside it. */
    double parentStart{0};
    double parentEnd{0};
    /** The scroll view's own size along the axis. */
    double viewport{0};
    /** `top`/`left` (pins to the viewport start) and `bottom`/`right` (pins to its end). */
    std::optional<double> inset;
    std::optional<double> endInset;
    bool operator==(const StickyGeometry& other) const;
  };

  using Frame = std::vector<std::pair<Tag, LoomProps>>;
  /** Writes a frame of paint. `onUIThread` false: the caller is not the UI thread and the platform must hop. */
  using Applier = std::function<void(Frame frame, bool onUIThread)>;
  /** Patches bound non-paint keys (layout lengths, other props) into the renderer's nodes and commits (worker). */
  using LayoutApplier = std::function<void(Frame frame)>;
  /** Adds (true) or removes (false) the platform's pan or gesture (pinch, rotation, press) recognizers of a view. */
  using PanAttacher = std::function<void(Tag tag, Kind kind, bool attach)>;
  /** Starts (true) or stops (false) the platform's keyboard tracking. */
  using KeyboardTracker = std::function<void(bool track)>;
  /** A view crossed into or out of its pinned position (`:stuck`). */
  using StuckReporter = std::function<void(Tag tag, bool stuck)>;

  static LoomSources& shared();
  /** True once anything was attached, bound or made sticky. */
  static bool used() {
    return used_.load(std::memory_order_relaxed);
  }

  static void setApplier(Applier applier);
  static void setLayoutApplier(LayoutApplier applier);
  static void setPanAttacher(PanAttacher attacher);
  static void setKeyboardTracker(KeyboardTracker tracker);
  static void setStuckReporter(StuckReporter reporter);

  // JavaScript (any thread).
  /** `tag` produces `sourceId` (a ScrollView's `scrollSource`, a View's `panSource` or `gestureSource`), one per kind. */
  void attach(Tag tag, uint32_t sourceId, Kind kind);
  void detach(Tag tag, Kind kind);
  /** Every source `tag` produces. */
  void detach(Tag tag);
  /**
   * Binds `tag`'s props to expressions: `{props: {opacity: expr, height: expr, progress: expr}, transform:
   * [[operation, expr], ...]}`. Paint is written in the same UI frame; any other key goes to `LayoutApplier`. An expression
   * is a number, `['source', id, channel]`, `['add'|'sub'|'mul'|'div'|'min'|'max', a, b]`, `['clamp', a, lo, hi]` or
   * `['interpolate', a, [inputs], [outputs], clampStart, clampEnd, [x1, y1, x2, y2]?]`, or `'interpolateColor'` with host colors as
   * outputs (only as a color key's whole expression). Throws `std::invalid_argument` with what was
   * wrong for a malformed spec (JavaScript validates first, so this is a Loom bug).
   */
  void bind(Tag tag, const folly::dynamic& spec);
  void unbind(Tag tag);
  /** A node was deleted: everything about it goes. */
  void dropTag(Tag tag);

  // The renderer, after a commit (worker thread). The new pin is applied by `flushSticky` with that commit's batch.
  void setSticky(Tag tag, const StickyGeometry& geometry);
  /** UI thread, right after a batch is mounted: pins the sticky views whose geometry changed, in the same frame. */
  void flushSticky();
  void clearSticky(Tag tag);

  // The platform (UI thread).
  void scrolled(Tag scrollTag, double x, double y);
  void setValue(uint32_t sourceId, uint8_t channel, double value);
  /**
   * A Loom signal's number, from JavaScript (any thread): readable by native expressions as the source
   * `kSignalBase | signalId` channel 0. Views that read it are redrawn without a commit.
   */
  void signalSet(uint32_t signalId, double value);
  static constexpr uint32_t kSignalBase = 0x80000000u;
  /** Ids of named sources (`registerNamed`) start here; scroll, pan and the other built-in sources count up from 3. */
  static constexpr uint32_t kNamedBase = 0x40000000u;

  /** A source a library or an app names (`"vendor.library.thing"`): process-wide, found by name, `channels` numbers. */
  struct NamedSource {
    uint32_t id{0};
    uint8_t channels{0};
  };
  /** The source called `name`; the same name is the same id, with at least `channels` channels. Any thread. */
  NamedSource registerNamed(const std::string& name, uint8_t channels);
  std::optional<NamedSource> findNamed(const std::string& name);
  /**
   * A new value of a source channel from any thread (the platform's own sources use `setValue` on the UI thread). Views
   * that read it are redrawn without a commit, props that read it follow the way a layout length does.
   */
  void publish(uint32_t sourceId, uint8_t channel, double value);

  /** An expression (`bind`'s form) compiled once, to be read from any thread. */
  struct Compiled;
  /** Nullptr when `spec` is malformed. */
  static std::shared_ptr<Compiled> compile(const folly::dynamic& spec);
  /** The value now. `timing` and `spring` give their target: a reader has no frame to follow them over. */
  double valueOf(const std::shared_ptr<void>& compiled);
  /** The safe area changed: kept for bindings made later, re-applied to those bound now. */
  void setSafeArea(double top, double right, double bottom, double left);
  /**
   * The pan of a view: translation, whether a finger is down, and the finger's velocity (points per second). With a
   * release spring (`setRelease`) the value springs from there on release instead of returning to 0 at once.
   */
  void panned(Tag tag, double x, double y, bool active, double vx = 0, double vy = 0, int fingers = 1);
  /**
   * A view's pinch scale (1 at rest), rotation in degrees, focal point in its coordinates, whether a finger is down,
   * and how many are. With `Release::stay` the scale and rotation carry on from where the last pinch left them.
   */
  void gestured(Tag tag, double scale, double rotation, double focalX, double focalY, bool pressed, int fingers = 1);
  /** A pointer (mouse, trackpad, stylus) over a view, in its coordinates; `inside` false once it leaves. */
  void pointed(Tag tag, double x, double y, bool inside);

  /** A pan source's release: a spring to 0 or to the snap point the release velocity points at. */
  struct Release {
    double stiffness{170};
    double damping{26};
    double mass{1};
    std::vector<double> snapX;
    std::vector<double> snapY;
    /** Values stay where the finger left them, and the next touch continues from there (no spring). */
    bool stay{false};
  };
  void setRelease(uint32_t sourceId, Release release);
  /** UI thread, every frame while a spring runs; false when every spring settled. */
  bool stepSprings(double dt);
  /** Starts the platform's frame loop, which calls `stepSprings` until it returns false. */
  using SpringDriver = std::function<void()>;
  static void setSpringDriver(SpringDriver driver);
  // Reads and listeners (JavaScript, any thread).
  /** The current value of a source channel (0 before it reports). */
  double read(uint32_t sourceId, uint8_t channel);
  /**
   * Watches an expression (the same form as `bind`'s): its value is queued whenever it changes, and the notifier
   * (`setWatchNotifier`) is called once until `takeWatchChanges` drains the queue. `timing`/`spring` pass their
   * target through.
   */
  void watch(uint32_t watchId, const folly::dynamic& expression);
  void unwatch(uint32_t watchId);
  std::vector<std::pair<uint32_t, double>> takeWatchChanges();
  using WatchNotifier = std::function<void()>;
  static void setWatchNotifier(WatchNotifier notifier);

  /** True when native sources write `key` of `tag` (a sticky view's transform, a bound key): no style transition animates it. */
  bool owns(Tag tag, LoomPropKey key) const;
  /** Starts the platform's keyboard tracking (a style reads `env(keyboard-inset-height)`). */
  void trackKeyboard() {
    markKeyboard();
  }
  /** True when some binding reads the keyboard, so the platform tracks it. */
  bool keyboardUsed();

 private:
  struct Expr {
    enum class Op : uint8_t {
      Const, Source, Add, Sub, Mul, Div, Min, Max, Clamp, Interpolate,
      Above, Below, Between, And, Or, Not, Select, Timing, Spring, Ext, Mod, Noise
    };
    Op op{Op::Const};
    double value{0};
    uint64_t source{0};
    std::vector<uint32_t> args;
    std::vector<double> inputs;
    std::vector<double> outputs;
    bool clampStart{true};
    bool clampEnd{true};
    /** `interpolateColor`: the outputs are host colors (ARGB), mixed per channel. */
    bool color{false};
    /** `interpolate`'s easing: a cubic bezier applied within each segment. */
    bool eased{false};
    std::array<double, 4> easing{};
    /** `timing` (ms, with `easing`) and `spring` parameters. */
    double duration{0};
    double stiffness{0};
    double damping{0};
    double mass{1};
    /** A follower's state: where it is, where it goes, and how far along (written while evaluating and stepping). */
    struct Follow {
      bool started{false};
      bool moving{false};
      double value{0};
      double from{0};
      double to{0};
      double elapsed{0};
      double velocity{0};
    };
    mutable Follow follow;
  };
  struct Binding {
    std::vector<Expr> nodes;
    std::vector<std::pair<LoomPropKey, uint32_t>> props;
    std::vector<std::pair<LoomPropKey, uint32_t>> layout;
    std::vector<std::pair<std::string, uint32_t>> transform;
    std::vector<uint64_t> sources;
    /** Holds a `timing` or `spring` node. */
    bool followers{false};
  };
  struct Watch {
    std::vector<Expr> nodes;
    uint32_t root{0};
    std::vector<uint64_t> sources;
    double last{0};
  };
  struct Sticky {
    StickyGeometry geometry;
    double translate{0};
    bool stuck{false};
  };

  static uint64_t keyOf(uint32_t sourceId, uint8_t channel) {
    return (uint64_t{sourceId} << 8) | channel;
  }
  static uint32_t parse(const folly::dynamic& value, std::vector<Expr>& nodes, std::vector<uint64_t>& sources);
  /** `follow` false: a follower is its target (a watch, a read). */
  double evaluate(const std::vector<Expr>& nodes, uint32_t index, bool follow = true) const;
  /** Advances the moving followers of `nodes` by `dt` seconds; true while any still moves. */
  static bool stepFollowers(const std::vector<Expr>& nodes, double dt);
  /** Builds and applies the paint and props of `tags` now; takes the lock. */
  void apply(const std::unordered_set<Tag>& tags, bool onUIThread);
  void unwatchLocked(uint32_t watchId);
  /** The paint of `tag` now (its bindings and sticky offset). */
  LoomProps paintOf(Tag tag) const;
  /** The bound non-paint props of `tag` now. */
  LoomProps layoutOf(Tag tag) const;
  double stickyTranslate(const Sticky& sticky) const;
  /** Recomputes the views that depend on `keys` and the stickies of `scrollTag` (0: none); takes the lock. */
  void update(const std::vector<uint64_t>& keys, Tag scrollTag, bool onUIThread);
  void markKeyboard();

  /** The values `Op::Ext` leaves read (`['ext', index]`), set by the host (`LoomPaint`) around an evaluation. */
  static thread_local const double* ext_;
  static std::atomic<bool> used_;
  mutable std::mutex mutex_;
  std::unordered_map<uint64_t, double> values_;
  std::unordered_map<std::string, NamedSource> named_;
  std::unordered_map<Tag, Binding> bindings_;
  std::unordered_map<uint64_t, std::unordered_set<Tag>> dependents_;
  std::unordered_map<Tag, std::vector<std::pair<uint32_t, Kind>>> producers_;
  /** The source of kind `kind` that `tag` produces, or 0. */
  uint32_t producerOf(Tag tag, Kind kind) const;
  struct Spring {
    Release release;
    bool running{false};
    double x{0}, y{0}, vx{0}, vy{0}, tx{0}, ty{0};
    /** Where a pan that grabs the view mid-spring starts from. */
    double grabX{0}, grabY{0};
    bool dragging{false};
  };
  std::unordered_map<uint32_t, Spring> springs_;
  /** A gesture source that stays: the scale and rotation the last pinch ended at, and the current one's. */
  struct Hold {
    double scale{1}, rotation{0}, lastScale{1}, lastRotation{0};
    bool pinching{false};
  };
  std::unordered_map<uint32_t, Hold> holds_;
  std::unordered_map<Tag, Sticky> stickies_;
  /** The last offset of each scroll view that holds a sticky view or produces a source. */
  std::unordered_map<Tag, std::pair<double, double>> scrollOffsets_;
  std::unordered_map<Tag, std::unordered_set<Tag>> stickiesByScroll_;
  std::unordered_set<Tag> dirtySticky_;
  /** Bindings whose followers still move: stepped by `stepSprings` every frame. */
  std::unordered_set<Tag> following_;
  std::unordered_map<uint32_t, Watch> watches_;
  std::unordered_map<uint64_t, std::unordered_set<uint32_t>> watchDependents_;
  std::vector<std::pair<uint32_t, double>> watchChanges_;
  bool watchNotified_{false};
  std::atomic<bool> stickyDirty_{false};
  bool keyboardTracked_{false};
};

} // namespace facebook::react
