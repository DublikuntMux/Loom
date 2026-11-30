/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#pragma once

#include <react/cxxstableapi/FrameworksGuard.h>

#if __has_include("FBReactNativeSpecJSI.h") // CocoaPod headers on Apple
#include "FBReactNativeSpecJSI.h"
#else
#include <FBReactNativeSpec/FBReactNativeSpecJSI.h>
#endif
#include <React/Bridging.h>
#include <React/Debug.h>
#include <React/RendererCore.h>
#include <folly/dynamic.h>
#include <react/renderer/loom/props/LoomProps.h>
#include <react/renderer/animated/EventEmitterListener.h>
#include <react/renderer/animated/event_drivers/EventAnimationDriver.h>
#include <react/renderer/animationbackend/AnimatedPropsBuilder.h>
#include <react/renderer/animationbackend/AnimationBackend.h>
#include <react/renderer/uimanager/UIManagerAnimationBackend.h>
#include <chrono>
#include <memory>
#include <mutex>
#include <algorithm>
#include <optional>
#include <string>
#include <unordered_map>
#include <vector>

namespace facebook::react {

using TimePointFunction = std::chrono::steady_clock::time_point (*)();
// A way to inject a custom time function for testing purposes.
// Default is `std::chrono::steady_clock::now`.
void g_setNativeAnimatedNowTimestampFunction(TimePointFunction nowFunction);

class AnimatedNode;
class AnimationDriver;
class PropsAnimatedNode;
class Scheduler;

using ValueListenerCallback = std::function<void(double)>;
using UiTask = std::function<void()>;

using EndResult = NativeAnimatedTurboModuleEndResult<bool, std::optional<double>, std::optional<double>>;

using AnimationEndCallback = AsyncCallback<EndResult>;

template <>
struct Bridging<EndResult> : NativeAnimatedTurboModuleEndResultBridging<EndResult> {};

class NativeAnimatedNodesManager : public std::enable_shared_from_this<NativeAnimatedNodesManager> {
 public:
  using DirectManipulationCallback = std::function<void(Tag, const folly::dynamic &)>;
  using FabricCommitCallback = std::function<void(std::unordered_map<Tag, folly::dynamic> &)>;
  using StartOnRenderCallback = std::function<void(std::function<void()> &&, bool isAsync)>;
  using StopOnRenderCallback = std::function<void(bool isAsync)>;
  using FrameRateListenerCallback = std::function<void(bool /* shouldEnableListener */)>;
  using ResolvePlatformColor = std::function<void(SurfaceId surfaceId, const RawValue &value, SharedColor &result)>;

  explicit NativeAnimatedNodesManager(
      DirectManipulationCallback &&directManipulationCallback,
      FabricCommitCallback &&fabricCommitCallback,
      ResolvePlatformColor &&resolvePlatformColor,
      StartOnRenderCallback &&startOnRenderCallback = nullptr,
      StopOnRenderCallback &&stopOnRenderCallback = nullptr,
      FrameRateListenerCallback &&frameRateListenerCallback = nullptr) noexcept;

  explicit NativeAnimatedNodesManager(std::shared_ptr<UIManagerAnimationBackend> animationBackend) noexcept;

  ~NativeAnimatedNodesManager() noexcept;

  // Non-copyable and non-movable to prevent accidental copies or moves of this resource-heavy manager
  NativeAnimatedNodesManager(const NativeAnimatedNodesManager &) = delete;
  NativeAnimatedNodesManager &operator=(const NativeAnimatedNodesManager &) = delete;
  NativeAnimatedNodesManager(NativeAnimatedNodesManager &&) = delete;
  NativeAnimatedNodesManager &operator=(NativeAnimatedNodesManager &&) = delete;

  // Whether this instance was constructed to use the shared AnimationBackend.
  // Latched at construction, so it is immune to later flips of the
  // process-global useSharedAnimatedBackend() flag.
  bool useSharedAnimatedBackend() const noexcept
  {
    return useSharedAnimatedBackend_;
  }

  template <typename T, typename = std::enable_if_t<std::is_base_of_v<AnimatedNode, T>>>
  T *getAnimatedNode(Tag tag) const
    requires(std::is_base_of_v<AnimatedNode, T>)
  {
    if (auto it = animatedNodes_.find(tag); it != animatedNodes_.end()) {
      return static_cast<T *>(it->second.get());
    }
    return nullptr;
  }

  std::optional<double> getValue(Tag tag) noexcept;

  // Loom: the value of a value node now, for a synchronous read from JavaScript
  // (`AnimatedValue.__getValue()` while native drives the value). Callable from the
  // JS thread: with JavaScript on the UI thread it reads directly; with JavaScript on
  // its own thread it waits at most for the frame step or event being applied.
  std::optional<double> getValueForJS(Tag tag) noexcept;

#pragma mark - Graph

  // Called from JS thread
  void createAnimatedNodeAsync(Tag tag, const folly::dynamic &config) noexcept;

  void createAnimatedNode(Tag tag, const folly::dynamic &config) noexcept;

  void connectAnimatedNodes(Tag parentTag, Tag childTag) noexcept;

  void connectAnimatedNodeToView(Tag propsNodeTag, Tag viewTag) noexcept;

  void connectAnimatedNodeToShadowNodeFamily(Tag propsNodeTag, std::shared_ptr<ShadowNodeFamily> family) noexcept;

  void disconnectAnimatedNodes(Tag parentTag, Tag childTag) noexcept;

  void disconnectAnimatedNodeFromView(Tag propsNodeTag, Tag viewTag) noexcept;

  void restoreDefaultValues(Tag tag) noexcept;

  void dropAnimatedNode(Tag tag) noexcept;

  void setAnimatedNodeValue(Tag tag, double value);

  void flattenAnimatedNodeOffset(Tag tag);

  void extractAnimatedNodeOffsetOp(Tag tag);

  void setAnimatedNodeOffset(Tag tag, double offset);

  void insertMutations(
      std::unordered_map<Tag, std::pair<ShadowNodeFamily::Weak, folly::dynamic>> &updates,
      AnimationMutations &mutations,
      AnimatedPropsBuilder &propsBuilder,
      bool hasLayoutUpdates = false);
  AnimationMutations onAnimationFrameForBackend(
      AnimatedPropsBuilder &propsBuilder,
      AnimationTimestamp timestamp,
      bool stepAnimations = true);
  AnimationMutations pullAnimationMutations(AnimationTimestamp timestamp, bool stepAnimations = true);

#pragma mark - Drivers

  void startAnimatingNode(
      int animationId,
      Tag animatedNodeTag,
      folly::dynamic config,
      std::optional<AnimationEndCallback> endCallback) noexcept;

  void stopAnimation(int animationId, bool isTrackingAnimation = false) noexcept;

  void addAnimatedEventToView(Tag viewTag, const std::string &eventName, const folly::dynamic &eventMapping) noexcept;

  void removeAnimatedEventFromView(Tag viewTag, const std::string &eventName, Tag animatedValueTag) noexcept;

  std::shared_ptr<EventEmitterListener> getEventEmitterListener() noexcept
  {
    return ensureEventEmitterListener();
  }

#pragma mark - Listeners

  void startListeningToAnimatedNodeValue(Tag tag, ValueListenerCallback &&callback) noexcept;

  void stopListeningToAnimatedNodeValue(Tag tag) noexcept;

  void schedulePropsCommit(
      Tag viewTag,
      const folly::dynamic &props,
      bool layoutStyleUpdated,
      bool forceFabricCommit,
      ShadowNodeFamily::Weak shadowNodeFamily = {}) noexcept;

  /**
   * Commits all pending animated property updates to their respective views.
   *
   * This method is the final step in the animation pipeline that applies
   * calculated property values to the actual UI components. It uses
   * Fabric-based updates if layout properties are affected, otherwise uses
   * direct manipulation.
   *
   * returns boolean indicating whether any changes were committed to views.
   *         Returns true if no changes were made, which helps the animation
   *         system determine if animations are still active.
   */
  bool commitProps();

  void scheduleOnUI(UiTask &&task)
  {
    {
      std::lock_guard<std::mutex> lock(uiTasksMutex_);
      operations_.push_back(std::move(task));
    }

    // Whenever a batch is flushed to the UI thread, start the onRender
    // callbacks to guarantee they run at least once. E.g., to execute
    // setValue calls.
    startRenderCallbackIfNeeded(true);
  }

  void onRender();

  void startRenderCallbackIfNeeded(bool isAsync);

  void updateNodes(const std::set<int> &finishedAnimationValueNodes = {}) noexcept;

  folly::dynamic getManagedProps(Tag tag) const noexcept;

  bool hasManagedProps() const noexcept;

  void onManagedPropsRemoved(Tag tag) noexcept;

  bool isOnRenderThread() const noexcept;

  void flushAnimatedNodesCreatedAsync() noexcept;

  void resolvePlatformColor(SurfaceId surfaceId, const RawValue &value, SharedColor &result) const;

 private:
  void stopRenderCallbackIfNeeded(bool isAsync) noexcept;

  bool onAnimationFrame(double timestamp);

  bool isAnimationUpdateNeeded() const noexcept;

  void stopAnimationsForNode(Tag nodeTag);

  std::shared_ptr<EventEmitterListener> ensureEventEmitterListener() noexcept;

  void handleAnimatedEvent(Tag tag, const std::string &eventName, const EventPayload &payload) noexcept;

  std::weak_ptr<UIManagerAnimationBackend> animationBackend_;

  // Latched per-instance copy of which backend this manager uses, set from the
  // constructor that ran (true for the shared-AnimationBackend ctor). Reads stay
  // stable even when the global useSharedAnimatedBackend() flag is re-overridden
  // on another RN runtime.
  const bool useSharedAnimatedBackend_;

  std::unique_ptr<AnimatedNode> animatedNode(Tag tag, const folly::dynamic &config) noexcept;

  static constinit thread_local bool isOnRenderThread_;

  // Loom: guards the nodes and their values against `getValueForJS` from another
  // thread. Unused (never locked) when JavaScript runs on the UI thread, where the
  // read cannot overlap a frame step.
  std::unique_lock<std::mutex> lockForJSReads() noexcept;
  const bool lockForJSReads_ = true;
  std::mutex jsReadMutex_;

  std::mutex animatedNodesCreatedAsyncMutex_;
  std::unordered_map<Tag, std::unique_ptr<AnimatedNode>> animatedNodesCreatedAsync_;
  std::unordered_map<Tag, std::unique_ptr<AnimatedNode>> animatedNodes_;
  std::unordered_map<Tag, Tag> connectedAnimatedNodes_;
  std::unordered_map<int, std::unique_ptr<AnimationDriver>> activeAnimations_;
  std::unordered_map<
      EventAnimationDriverKey,
      std::vector<std::unique_ptr<EventAnimationDriver>>,
      std::hash<facebook::react::EventAnimationDriverKey>>
      eventDrivers_;
#if LOOM_RENDERER
  /**
   * Loom: the nodes updated this frame. Filled and cleared every frame, so it keeps its storage (a
   * hash set allocates per insert and frees on clear); `normalize` sorts out duplicates once a frame.
   */
  class LoomTagSet {
   public:
    void insert(Tag tag) {
      sorted_ = sorted_ && (tags_.empty() || tags_.back() < tag);
      tags_.push_back(tag);
    }
    bool empty() const {
      return tags_.empty();
    }
    void clear() {
      tags_.clear();
      sorted_ = true;
    }
    bool contains(Tag tag) const {
      return sorted_ ? std::binary_search(tags_.begin(), tags_.end(), tag)
                     : std::find(tags_.begin(), tags_.end(), tag) != tags_.end();
    }
    void erase(Tag tag) {
      tags_.erase(std::remove(tags_.begin(), tags_.end(), tag), tags_.end());
    }
    void normalize() {
      if (!sorted_) {
        std::sort(tags_.begin(), tags_.end());
        tags_.erase(std::unique(tags_.begin(), tags_.end()), tags_.end());
        sorted_ = true;
      }
    }
    std::vector<Tag>::const_iterator begin() const {
      return tags_.begin();
    }
    std::vector<Tag>::const_iterator end() const {
      return tags_.end();
    }

   private:
    std::vector<Tag> tags_;
    /** Sorted with no duplicates (inserts in increasing order keep it so). */
    bool sorted_{true};
  };
  LoomTagSet updatedNodeTags_;
#else
  std::unordered_set<Tag> updatedNodeTags_;
#endif

  mutable std::mutex connectedAnimatedNodesMutex_;

  std::mutex uiTasksMutex_;
  std::vector<UiTask> operations_;

  /*
   * Tracks whether a event-driven animation is currently in progress.
   * This is set to true when an event handler triggers an animation,
   * and reset to false when UI tick results in no changes to UI from
   * animations.
   */
  bool isEventAnimationInProgress_{false};

  // React context required to commit props onto Component View
  const DirectManipulationCallback directManipulationCallback_;
  const FabricCommitCallback fabricCommitCallback_;

  const ResolvePlatformColor resolvePlatformColor_;

  /*
   * Tracks whether the render callback loop for animations is currently active.
   */
  std::atomic_bool isRenderCallbackStarted_{false};
  const StartOnRenderCallback startOnRenderCallback_;
  const StopOnRenderCallback stopOnRenderCallback_;
  const FrameRateListenerCallback frameRateListenerCallback_;

  std::shared_ptr<EventEmitterListener> eventEmitterListener_{nullptr};

  std::unordered_map<Tag, folly::dynamic> updateViewProps_{};
  std::unordered_map<Tag, folly::dynamic> updateViewPropsDirect_{};
  std::unordered_map<Tag, std::pair<ShadowNodeFamily::Weak, folly::dynamic>> updateViewPropsForBackend_{};
  std::unordered_map<Tag, std::pair<ShadowNodeFamily::Weak, folly::dynamic>> updateViewPropsDirectForBackend_{};
  std::unordered_set<Tag> shouldRequestAsyncFlush_{};
  /*
   * Sometimes a view is not longer connected to a PropsAnimatedNode, but
   * NativeAnimated has previously changed the view's props via direct
   * manipulation, we use unsyncedDirectViewProps_ to keep track of those
   * props, to make sure later Fabric commits will not override direct
   * manipulation result on this view.
   */
  mutable std::mutex unsyncedDirectViewPropsMutex_;
  std::unordered_map<Tag, folly::dynamic> unsyncedDirectViewProps_{};

  int animatedGraphBFSColor_ = 0;
#ifdef REACT_NATIVE_DEBUG
  bool warnedAboutGraphTraversal_ = false;
#endif

#if LOOM_RENDERER
  /**
   * Loom: a props node compiled once into typed slots (sorted by key, last write wins), evaluated per
   * frame into one `LoomProps` with no config walk, no string and no map. Rebuilt when the node graph
   * changes (`loomPrograms_` is cleared on create, connect and drop).
   */
  struct LoomPropsProgram;
  std::unordered_map<Tag, std::unique_ptr<LoomPropsProgram>> loomPrograms_;
  /** The shadow-node family each props node was connected to (`connectAnimatedNodeToShadowNodeFamily`). */
  std::unordered_map<Tag, ShadowNodeFamily::Weak> loomFamilies_;
  struct LoomViewUpdate {
    ShadowNodeFamily::Weak family;
    LoomProps props;
    bool layout{false};
    bool pending{false};
  };
  /**
   * This frame's typed props per view, for the shared backend. Entries stay between frames (their
   * storage is reused); `loomPendingTags_` names the ones written this frame.
   */
  std::unordered_map<Tag, LoomViewUpdate> loomBackendUpdates_;
  std::vector<Tag> loomPendingTags_;
  /** Bumped when a node is created or dropped, or an edge added or removed. */
  uint64_t loomGraphVersion_{1};
  /** Each updated node's downstream nodes in update order (`first`: no cycle), at `loomDownstreamVersion_`. */
  std::unordered_map<Tag, std::pair<bool, std::vector<AnimatedNode*>>> loomDownstream_;
  uint64_t loomDownstreamVersion_{0};
  std::vector<std::pair<const std::vector<AnimatedNode*>*, bool>> loomFrameLists_;
  const std::vector<AnimatedNode*>* loomDownstreamOf(Tag tag);
  bool loomUpdateNodesFromRoots(const std::set<int>& finishedAnimationValueNodes);
  const LoomPropsProgram* loomProgramFor(PropsAnimatedNode& node);
  void loomUpdatePropsNode(PropsAnimatedNode& node, bool forceFabricCommit);
  void loomInsertMutations(AnimationMutations& mutations);
#endif

  // Protects the register/publish and exchange/stop lifecycle for the shared
  // AnimationBackend callback.
  std::mutex animationBackendCallbackMutex_;
  std::optional<CallbackId> animationBackendCallbackId_;

  friend class ColorAnimatedNode;
  friend class AnimationDriver;
  friend class AnimationTestsBase;
};
} // namespace facebook::react
