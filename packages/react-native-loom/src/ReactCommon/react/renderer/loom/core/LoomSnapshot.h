/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#pragma once

// Only the Loom renderer build (LOOM_RENDERER) compiles this header; without it Fabric is untouched.
#if LOOM_RENDERER

#include <cstdint>
#include <filesystem>
#include <folly/dynamic.h>
#include <mutex>
#include <optional>
#include <future>
#include <string>
#include <unordered_map>
#include <vector>

#include <react/renderer/core/ReactPrimitives.h>

namespace facebook::react {

/**
 * One node of a first-screen snapshot: what the native renderer held after the captured screen was
 * ready. `jsType` and `propsHash` come from the JS capture records (the JS host type and a digest of
 * the JS-form props); a replay uses everything else.
 */
struct SnapshotNode {
  Tag tag{0};
  std::string componentName; // the renderer's component name (View, Paragraph, ...)
  std::string jsType; // the host type React passes (RCTView, LoomText, ...)
  /**
   * The renderer type the replay creates when it differs from `jsType` (an elided `Text` passes
   * `LoomText` but is a `RCTText`/`RCTVirtualText` node). Empty: `jsType` is the renderer type too.
   */
  std::string nativeType;
  uint32_t propsHash{0}; // the JS records' digest of the JS-form props (0 for raw text)
  folly::dynamic props; // the renderer node's merged props
  std::string text; // raw text nodes
  bool isText{false};
  /**
   * A `<LoomShell>` root: `shellId` names the region and `shellColor` is its placeholder color,
   * already processed by the JS capture (an ARGB int, or a dynamic-colour object) - native has no
   * CSS colour parser, so the placeholder props carry the value the props writer would have sent.
   * Null means the capture resolved none. The region's own subtree is never stored: `children` are
   * the synthetic placeholders (`placeholder=true`), which replace it on screen.
   */
  std::string shellId;
  folly::dynamic shellColor;
  /**
   * Suspense boundaries (React-side, not host nodes): how many boundaries open before this node
   * (`boundaryOpen`) and close after it (`boundaryClose`). React hydrates a boundary's content in a
   * later pass, so hydration needs to know where each ends. Both are 0 for most nodes.
   */
  uint8_t boundaryOpen{0};
  uint8_t boundaryClose{0};
  /** A synthetic placeholder inside a shell region: created at replay, never adopted by React. */
  bool placeholder{false};
  std::vector<Tag> children;
  /**
   * The replay mirror only (never serialised): a shell root's top-level placeholder tags, in order.
   * The hydration tree reports them next to a shell root with no children, so React claims none.
   */
  std::vector<Tag> shellPlaceholders;
};

/** A captured screen: one tree, the environment it was captured in, and when. */
struct Snapshot {
  /**
   * 2: the capture before the JS-number merge fix wrote nodes with no types; those files are misses.
   * 3: LoomShell regions (`shellId`, `placeholder`) and Suspense boundary marks (`boundaryOpen/Close`).
   * 4: `appKey`, the module name of the surface that captured it (a replay must run the same app),
   * and `buildNumber` in the environment.
   */
  static constexpr uint32_t kVersion = 4;

  uint32_t version{kVersion};
  std::string routeKey;
  std::string appKey;
  std::string appVersion;
  std::string buildNumber; // a new native build never replays an older build's snapshot
  std::string scheme; // light / dark
  std::string locale;
  float width{0}; // dp / pt
  float height{0};
  float fontScale{1};
  int64_t capturedAtMs{0};
  /** How long this snapshot stays fresh; set by the capture call. */
  int64_t maxAgeMs{24 * 60 * 60 * 1000};
  std::vector<Tag> rootChildren;
  /** Parents before children (a preorder walk of `rootChildren`). */
  std::vector<SnapshotNode> nodes;
};

/**
 * The replayed tree with its replay tags, in the shape JS hydrates from: no props (a prop difference
 * is a hydration mismatch by design), only what `canHydrate*` compares and `Adopt` needs.
 */
struct SnapshotMirror {
  std::vector<Tag> rootChildren;
  /** Parents before children. */
  std::vector<SnapshotNode> nodes;
};

/**
 * A `<LoomShell>` region the JS capture reported: the tag of its root, its label, and the processed
 * color for its placeholders. The binding fills in the capture's scheme default when the app gave
 * none, so `color` is never null when the export runs.
 */
struct SnapshotShell {
  Tag tag{0};
  std::string id;
  folly::dynamic color;
};

/**
 * True when the tree is sound: unique non-zero tags, every child reference names a node, each node
 * has at most one parent, raw text has no children, and every node is reachable from `rootChildren`
 * (so no cycle). A file that fails is a miss; a replay never builds from one.
 */
bool snapshotIsSound(const Snapshot& snapshot);

/** The JSON form; `fromDynamic` returns false on any shape error (a corrupt file is a miss). */
folly::dynamic toDynamic(const Snapshot& snapshot);
bool fromDynamic(const folly::dynamic& value, Snapshot& snapshot);

/** What a snapshot is only valid in: every field must match, sizes within one dp. */
struct LoomSnapshotEnv {
  std::string appVersion;
  std::string buildNumber;
  std::string scheme;
  std::string locale;
  float fontScale{1};
  float width{0};
  float height{0};
};

/** `now` in ms since the epoch. */
int64_t snapshotNowMs();

/**
 * The on-disk store: one JSON file per (route, environment), an index that maps a launch key to the
 * route it led to and keeps each route's mismatch/disabled counters, and an LRU bound of 8 files.
 *
 * One directory, set once by the platform. `load` runs at surface start (a few KB of JSON, once);
 * `save` and the counters run on the worker job that captures. Thread safe: the two may overlap.
 * A miss is nullopt, never an exception: a corrupt or stale file is deleted and the launch is normal.
 *
 * Policy (blueprint S7), all in this class:
 * - Mismatch fallback: `recordMismatch` twice without a `recordHydrated` between disables the route
 *   and deletes its file; a disabled route never loads and is never captured again (a permanent
 *   "normal launch" for it, which is also what `disable` from the app means).
 * - Privacy: capture is refused for `sensitive` screens by the JS API before it gets here, and the
 *   environment has no personal data in it. There is no string setting type, so no native deny list:
 *   the JS `sensitive` flag is the whole policy.
 * - Freshness: `Snapshot::maxAgeMs`, set by the capture call; an older file is a miss and deleted.
 * - Invalidation: every environment field (including the app version) must match, sizes within 1 dp.
 */
class LoomSnapshotStore {
 public:
  static constexpr size_t kMaxSnapshots = 8;
  static LoomSnapshotStore& shared();

  /** The platform's storage directory (created on demand). Called once at host init. */
  void setDirectory(std::string directory);
  /** The launching deep link (or "default"), set at surface start; the capture learns its route. */
  void setLaunchKey(std::string launchKey);
  std::string launchKey() const;
  /** The launch's environment (version, scheme, locale, font scale, size), set once by the host. */
  void setEnv(LoomSnapshotEnv env);
  LoomSnapshotEnv env() const;

  /** The snapshot this launch key led to, when it is fresh and the environment matches. */
  /**
   * Starts the read+parse for `launchKey` on a background thread so the surface's replay does not
   * pay it. Only the file is read and parsed; the environment is checked when the replay takes the
   * result, against the values live at surface start.
   */
  void preload(const std::string& launchKey);
  /** Waits (bounded) for that preload; null when it is not ready or its environment changed. */
  std::optional<Snapshot> takePreloaded(const std::string& launchKey, const LoomSnapshotEnv& env);

  std::optional<Snapshot> load(const std::string& launchKey, const LoomSnapshotEnv& env);
  /** Stores `snapshot` for its route and teaches `launchKey` that route. */
  void save(const Snapshot& snapshot, const std::string& launchKey);

  /** A hydration mismatch: at 2 in a row (no hydration between) the route is disabled. */
  void recordMismatch(const std::string& routeKey);
  /** A successful hydration ends the mismatch streak. */
  void recordHydrated(const std::string& routeKey);
  /** Forgets the route's snapshot now (`LoomSnapshot.disable`, and the mismatch policy). */
  void disable(const std::string& routeKey);
  /** True when the route has no usable snapshot any more. */
  bool disabled(const std::string& routeKey);
  /** Deletes the route's file but leaves the route enabled (the next capture writes it again). */
  void remove(const std::string& routeKey);
  /** Deletes every snapshot file and the index; the store is empty (in memory too). */
  void clearAll();
  /** `clearAll` for an app that knows its content changed (the reason is traced). */
  void invalidate(const std::string& reason);
  /**
   * The JS bundle (and build) this process runs, as an identity string. It never invalidates a
   * snapshot (a snapshot stays valid until the view tree mismatches); it only re-enables a disabled
   * route whose recorded bundle is another one, so a fixed release gets its snapshot back.
   */
  void noteBundle(const std::string& identity);
  /**
   * What the store holds, for development tools: `{launchRoute, lastLaunch: {launchKey, outcome, readMs,
   * parseMs}, routes: [{route, file, bytes, ageMs, nodes, appVersion, scheme, locale, width, height,
   * fontScale, mismatches, disabled}]}`.
   */
  folly::dynamic describe();
  /** How the last `load` ended (`hit`, `route-disabled`, ...), for the replay trace. */
  std::string lastOutcome() const;

 private:
  LoomSnapshotStore() = default;
  struct RouteInfo {
    std::string file;
    int mismatches{0};
    bool disabled{false};
    /** The app version the route was disabled under: a different version enables it again. */
    std::string disabledAtVersion;
    std::string disabledAtBuild;
    int64_t lastUsedMs{0};
    /** The bundle identity noted when the route was last saved or seen (see `noteBundle`). */
    std::string bundle;
  };
  void applyBundleLocked();
  /** A disabled route comes back on a new app version: one bad release must not disable it forever. */
  static void reEnableOnNewVersion(
      RouteInfo& route,
      const std::string& appVersion,
      const std::string& buildNumber);

  /** The file name for (route, env): a stable 32-bit FNV-1a of the environment. */
  static std::string fileNameFor(const std::string& routeKey, const LoomSnapshotEnv& env);
  static uint32_t envHash(const std::string& routeKey, const LoomSnapshotEnv& env);
  static bool envMatches(const Snapshot& snapshot, const LoomSnapshotEnv& env);

  std::filesystem::path filePath(const std::string& name) const;
  void readIndexLocked();
  void writeIndexLocked();
  void eraseFileLocked(const std::string& file);
  void trimLocked();
  bool writeFileAtomically(const std::filesystem::path& path, const std::string& contents);

  /** How the last `load` ended: a hit, or the reason for a miss. */
  struct LaunchOutcome {
    std::string launchKey;
    std::string outcome;
    double readMs{0};
    double parseMs{0};
  };

  mutable std::mutex mutex_;
  LaunchOutcome lastLaunch_;
  std::filesystem::path directory_;
  std::string launchKey_{"default"};
  std::shared_future<std::optional<Snapshot>> preloaded_;
  std::string preloadedKey_;
  LoomSnapshotEnv preloadedEnv_;
  LoomSnapshotEnv env_;
  bool indexLoaded_{false};
  std::string bundle_;
  std::unordered_map<std::string, std::string> launchKeys_; // launch key -> route key
  std::unordered_map<std::string, RouteInfo> routes_; // route key -> file + counters
};

} // namespace facebook::react

#endif // LOOM_RENDERER
