/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#pragma once

// LoomList on the renderer (plan 3, 7, 8): one controller per list node. It owns the list core, the native-row
// instances and their pools, and turns each core frame into ordinary renderer edits (create, props, insert, commit), so
// the rows reach the host in the same mount batch as everything else. Worker thread only, except the inbox.

#if LOOM_RENDERER

#include <atomic>
#include <chrono>
#include <functional>
#include <memory>
#include <mutex>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include <folly/dynamic.h>
#include <react/renderer/core/ReactPrimitives.h>
#include <react/renderer/loom/binding/LoomCommitFormat.h>
#include <react/renderer/loom/core/LoomRenderer.h>

#include "LoomListCore.h"

namespace facebook::react::loom_list {

/** Native-row instances use tags above everything JS allocates (plan 7.2 item 3). Never reused, never shared with JS. */
constexpr Tag kListTagBase = 1500000000;

/** What the host publishes for one list, readable from any thread. The worker takes a snapshot at each step. */
struct HostState {
  std::atomic<double> offset{0};
  std::atomic<double> velocity{0};
  std::atomic<uint32_t> seq{0};
  /** A step is queued: the host does not queue another until it ran. */
  std::atomic<bool> queued{false};
  /** Drag: 0 none, 1 begin, 2 move, 3 end, 4 cancel. */
  std::atomic<int> dragPhase{0};
  std::atomic<uint64_t> dragKey{0};
  std::atomic<double> dragCenter{0};
  /** A tap or long press waiting for the worker: the point in content dip. */
  std::atomic<int> pressPending{0};
  std::atomic<float> pressX{0};
  std::atomic<float> pressY{0};
  std::atomic<bool> pressLong{false};
  /** The host's pull-to-refresh released: the core reports it as a `refresh` list event (plan 6.4). */
  std::atomic<int> refreshPending{0};
  /** Measured UI-thread cost of apply ops, in microseconds (plan 8.1): create, patch, attach. */
  std::atomic<float> costCreate{80};
  std::atomic<float> costPatch{20};
  std::atomic<float> costAttach{20};
  /** The per-frame UI apply budget in microseconds (plan 8.1); 0 disables the budget. */
  std::atomic<uint32_t> budgetUs{4000};
  std::function<void()> wake;
};

/** The host side's entry point: published offsets reach the list's worker step (plan 8). */
class ListInbox {
 public:
  static ListInbox& get();
  std::shared_ptr<HostState> add(Tag tag);
  void remove(Tag tag);
  /** Any thread. Stores the offset and queues one step when none is queued. */
  void publish(Tag tag, double offset, double velocity);
  void publishDrag(Tag tag, int phase, uint64_t key, double center);
  void publishPress(Tag tag, float x, float y, bool longPress);
  /** A pull-to-refresh gesture completed on the host. */
  void publishRefresh(Tag tag);
  void publishCosts(Tag tag, float create, float patch, float attach);
  void publishBudget(Tag tag, uint32_t microseconds);

 private:
  std::mutex mutex_;
  std::unordered_map<Tag, std::shared_ptr<HostState>> states_;
};

/** One projected native row: the template and the entries of each of its nodes. Shared with the core's record. */
struct NativeRowData {
  const loom_commit::Template* tmpl{nullptr};
  uint32_t templateId{0};
  std::vector<loom_commit::ListRecordNode> nodes;
};

class ListController {
 public:
  ListController(Tag tag, std::shared_ptr<HostState> host);
  ~ListController();

  // From the commit (worker, in the order JS wrote them).
  void configure(const std::vector<double>& words);
  void splice(const loom_commit::ListOp& op);
  void records(loom_commit::ListOp& op);
  void command(const std::vector<double>& words);

  /** One step: read the host state, plan, prepare and place rows, emit one commit and the events. */
  void step(LoomRenderer& renderer);
#ifdef LOOM_TEST_HOOKS
  /**
   * Test-only (LOOM_TEST_HOOKS plus the list's `testHooks` word): stop a step after this many plan rounds, so a test
   * can change the viewport between rounds and hold a staged frame open across the change. 0 runs the whole loop.
   */
  static std::atomic<int> testStopAfterRounds;
#endif
  bool wantsStep() const {
    return dirty_;
  }
  void markDirty() {
    dirty_ = true;
  }
  /** The row instances' nodes are dropped with the list. */
  Tag tag() const {
    return tag_;
  }

 private:
  struct Instance {
    Tag base{0};
    uint32_t templateId{0};
    std::shared_ptr<const NativeRowData> data;
    std::vector<folly::dynamic> props;
    std::vector<std::string> text;
    folly::dynamic placement;
    Key key{kNoKey};
    bool visible{false};
    /** Bumped on every rebind; published to the host only when `testHooks_` is on (the stale-frame check). */
    uint32_t contentVersion{0};
  };

  // setup
  Config makeConfig(const std::vector<double>& words) const;

  // rows
  Instance* bindNative(LoomRenderer& renderer, const Placement& placement, const std::shared_ptr<const NativeRowData>& data);
  std::unique_ptr<Instance> createInstance(LoomRenderer& renderer, const std::shared_ptr<const NativeRowData>& data);
  void rebind(LoomRenderer& renderer, Instance& instance, const std::shared_ptr<const NativeRowData>& data);
  void release(LoomRenderer& renderer, Key key);
  void trimPools(LoomRenderer& renderer);
  Tag rootTagOf(Key key) const;
  folly::dynamic placementProps(const Placement& placement, bool visible) const;
  void applyPlacement(LoomRenderer& renderer, Tag tag, folly::dynamic& last, const Placement& placement);

  // frame handling
  void syncCells(LoomRenderer& renderer);
  bool prepare(LoomRenderer& renderer, const Frame& frame);
  /** Rows whose content arrived after the core attached them: bind or place them at the core's placement. */
  bool placePending(LoomRenderer& renderer);
  void measure(LoomRenderer& renderer);
  /**
   * A row's layout can still change after it was measured (its text is measured after the first layout of a rebound
   * instance). The core keeps the size it was told, so a stale one leaves a hole or an overlap until the row leaves.
   * Reads every bound row's current layout size and corrects the core's; true when any size changed.
   */
  bool reconcileSizes(LoomRenderer& renderer);

  /** What binding the row's record costs the UI thread, microseconds: the measured per-op costs times its nodes. */
  uint32_t bindCost(Key key) const;
  void commitTree(LoomRenderer& renderer);
  void publishHostProps(LoomRenderer& renderer, const Frame& frame);
  void emitEvents(LoomRenderer& renderer, const Frame& frame, double scroll);
  void handleDrag(LoomRenderer& renderer);
  void handlePress(LoomRenderer& renderer);
  void handleRefresh(LoomRenderer& renderer);
  Key keyOfRowTag(Tag rowTag) const;
  bool isMeasured(Key key, float width) const;

  Tag tag_;
  std::shared_ptr<HostState> host_;
  ListCore core_;
  Config config_;
  bool horizontal_{false};
  bool recycle_{false};
  bool nativeRows_{true};
  bool reorderable_{false};
  uint32_t listId_{0};
  bool hold_{false};
  /** The first complete frame was drawn; pool pre-warm may start (plan 7.5). */
  bool warm_{false};
  /** Bench-only (LoomList `loomTestHooks`): publish each bound row's placement and content version to the host. */
  bool testHooks_{false};
  bool dirty_{false};
  bool configured_{false};

  // rows
  std::unordered_map<Key, std::unique_ptr<Instance>> bound_;
  std::unordered_map<uint32_t, std::vector<std::unique_ptr<Instance>>> pool_;
  std::unordered_map<uint32_t, uint32_t> peak_;
  std::unordered_map<Key, Tag> reactCells_;
  std::unordered_set<Key> reactKeys_;
  std::unordered_set<Key> attachedKeys_;
  std::unordered_set<Key> needRecords_;
  std::unordered_set<Key> requestedRecords_;
  /** Rows attached before their content existed (a record or a React cell that arrived later). */
  std::unordered_set<Key> attachPending_;
  std::vector<Key> measuring_;
  std::unordered_map<Key, Placement> measuringPlacement_;
  std::vector<uint64_t> lastWindow_;
  /** The first step always tells JS the window (possibly empty): a native-only list clears any cells it rendered. */
  bool windowSent_{false};
  std::unordered_set<Key> rebindKeys_;
  /** Cell nodes already read: tag -> key (0 for a child that is not a cell). */
  std::unordered_map<Tag, Key> cellKeyOfTag_;
  /** The placement props last applied to each React cell. */
  std::unordered_map<Tag, folly::dynamic> cellPlacement_;
  uint32_t maxAttachedNative_{0};

  // host props bookkeeping
  uint32_t offsetSeq_{0};
  float lastContentSize_{-1};
  OffsetMap lastMap_;
  bool mapSent_{false};
  std::vector<double> lastSticky_;
  bool released_{false};
  uint32_t lastAnchorIndex_{~0u};
  std::chrono::steady_clock::time_point lastViewableAt_{};
  /** This step asked the core for the viewable set, so `lastViewableAt_` moves when its events are emitted. */
  bool viewableComputed_{false};
  std::chrono::steady_clock::time_point overlayDeadline_{};
  bool overlayWaiting_{false};
  double lastScroll_{0};
  float lastViewport_{0};
  float lastCross_{0};

  // pending commands
  struct PendingOffset {
    bool set{false};
    double offset{0};
    bool animated{false};
  } pendingOffset_;

  /**
   * An animated scroll (plan 9.1). A close target is one host animation to its exact offset. A far target first jumps
   * (staged) to one viewport before it, then the host animates the last viewport once those rows are measured.
   */
  struct AnimatedScroll {
    bool active{false};
    bool preJumped{false};
    uint32_t index{0};
    /** The destination key: a splice above it moves its index while the animation is prepared. */
    Key key{kNoKey};
    Align align{Align::Start};
    float offset{0};
    /** A final offset that is not an index's (scrollToOffset): animate exactly there. */
    bool hasFinal{false};
    double final{0};
  } animated_;

  void beginAnimatedScroll(uint32_t index, Align align, float offset, bool hasFinal, double final);
  /** Stores the list's measured average row size for its `listId` (plan 9.2; averages only, no per-key sizes). */
  void rememberAverage();
  /** After the first paint, creates a few spare instances per template in idle steps (plan 7.5 pre-warm). */
  void prewarm(LoomRenderer& renderer);
  /** Sends the host animation when the destination's visible rows have sizes; true when it did. */
  bool tryFinishAnimatedScroll();
};

/** All lists of one surface. Created by the commit apply state and kept for the surface's life. */
class ListManager : public std::enable_shared_from_this<ListManager> {
 public:
  /** Runs `work` on the worker, in its queue (see LoomBinding `submitWorkerOperation`). */
  using Submit = std::function<void(std::function<void()>)>;

  explicit ListManager(Submit submit);

  /** Applies the list ops of a commit and runs one step for each list they touched. */
  void process(LoomRenderer& renderer, loom_commit::Commit& commit);
  /** Nodes the renderer dropped: their lists are disposed. */
  void forget(const std::vector<Tag>& tags);

 private:
  ListController& controllerFor(Tag tag);
  void wake(Tag tag);
  void stepFromHost(Tag tag);

  Submit submit_;
  LoomRenderer* renderer_{nullptr};
  std::unordered_map<Tag, std::unique_ptr<ListController>> controllers_;
};

}  // namespace facebook::react::loom_list

#endif  // LOOM_RENDERER
