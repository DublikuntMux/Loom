/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 * This source code is licensed under the MIT license found in the LICENSE file in the root directory of this source tree.
 */

// First-screen snapshots: the JSON round trip, the store's freshness/environment/LRU/mismatch
// policy, replaying a captured tree, and dropping an event on a replayed (handle-less) node.

#include <chrono>
#include <filesystem>
#include <memory>
#include <string>
#include <vector>

#include <folly/json.h>
#include <gtest/gtest.h>

#include <react/renderer/loom/binding/LoomEventManager.h>
#include <react/renderer/loom/core/LoomRenderer.h>
#include <react/renderer/loom/core/LoomSnapshot.h>

#include "LoomTestTraits.h"

namespace facebook::react {

namespace {

LoomRenderer::NativeOperations testOperations() {
  LoomRenderer::NativeOperations operations;
  operations.applyBatch = [](SurfaceId, LoomMountBatch) {};
  operations.registerEventTarget = [](SurfaceId, Tag, InstanceHandle::Shared) {};
  operations.unregisterEventTarget = [](SurfaceId, Tag) {};
  return operations;
}

void makeRoot(LoomRenderer& renderer, Tag tag = 1) {
  renderer.setConstraints(200, 200, 200, 200);
  renderer.createNode(tag, "Root", folly::dynamic::object());
}

folly::dynamic sizedProps(float width) {
  return folly::dynamic::object("width", width)("height", 20.0)("collapsable", false);
}

Snapshot sampleSnapshot(const std::string& routeKey = "home") {
  Snapshot snapshot;
  snapshot.routeKey = routeKey;
  snapshot.appVersion = "1.0";
  snapshot.scheme = "light";
  snapshot.locale = "en-US";
  snapshot.width = 390;
  snapshot.height = 844;
  snapshot.fontScale = 1;
  snapshot.capturedAtMs = snapshotNowMs();
  snapshot.maxAgeMs = 60 * 60 * 1000;
  snapshot.rootChildren = {2};
  SnapshotNode view;
  view.tag = 2;
  view.componentName = "RCTView";
  view.jsType = "RCTView";
  view.nativeType = "RCTView";
  view.propsHash = 12345;
  view.props = folly::dynamic::object("width", 100.0)("height", 50.0);
  view.children = {4};
  SnapshotNode text;
  text.tag = 4;
  text.componentName = "RCTRawText";
  text.isText = true;
  text.text = "hello";
  snapshot.nodes = {view, text};
  return snapshot;
}

/** A minimal but valid snapshot: one view with one raw-text child, root-level. */
Snapshot source_snapshot() {
  return sampleSnapshot();
}

LoomSnapshotEnv sampleEnv() {
  LoomSnapshotEnv env;
  env.appVersion = "1.0";
  env.scheme = "light";
  env.locale = "en-US";
  env.fontScale = 1;
  env.width = 390;
  env.height = 844;
  return env;
}

std::filesystem::path freshDirectory(const char* name) {
  auto directory = std::filesystem::temp_directory_path() /
      ("loom-snapshot-test-" + std::string(name) + "-" +
       std::to_string(static_cast<long long>(snapshotNowMs())));
  std::filesystem::remove_all(directory);
  LoomSnapshotStore::shared().setDirectory(directory.string());
  return directory;
}

} // namespace

TEST(LoomSnapshotTest, DynamicRoundTripKeepsEveryField) {
  const auto original = sampleSnapshot();
  Snapshot parsed;
  ASSERT_TRUE(fromDynamic(folly::parseJson(folly::toJson(toDynamic(original))), parsed));
  EXPECT_EQ(parsed.version, original.version);
  EXPECT_EQ(parsed.routeKey, original.routeKey);
  EXPECT_EQ(parsed.appVersion, original.appVersion);
  EXPECT_EQ(parsed.scheme, original.scheme);
  EXPECT_EQ(parsed.locale, original.locale);
  EXPECT_EQ(parsed.width, original.width);
  EXPECT_EQ(parsed.height, original.height);
  EXPECT_EQ(parsed.fontScale, original.fontScale);
  EXPECT_EQ(parsed.capturedAtMs, original.capturedAtMs);
  EXPECT_EQ(parsed.maxAgeMs, original.maxAgeMs);
  ASSERT_EQ(parsed.rootChildren.size(), 1u);
  EXPECT_EQ(parsed.rootChildren[0], 2);
  ASSERT_EQ(parsed.nodes.size(), 2u);
  EXPECT_EQ(parsed.nodes[0].componentName, "RCTView");
  EXPECT_EQ(parsed.nodes[0].jsType, "RCTView");
  EXPECT_EQ(parsed.nodes[0].nativeType, "RCTView");
  EXPECT_EQ(parsed.nodes[0].propsHash, 12345u);
  EXPECT_EQ(parsed.nodes[0].props["width"].asDouble(), 100.0);
  EXPECT_EQ(parsed.nodes[0].children, (std::vector<Tag>{4}));
  EXPECT_TRUE(parsed.nodes[1].isText);
  EXPECT_EQ(parsed.nodes[1].text, "hello");
}

TEST(LoomSnapshotTest, FromDynamicRejectsABrokenShape) {
  Snapshot parsed;
  EXPECT_FALSE(fromDynamic(folly::dynamic::array(), parsed));
  EXPECT_FALSE(fromDynamic(folly::dynamic::object("version", 1), parsed));
  auto value = toDynamic(sampleSnapshot());
  value["nodes"] = folly::dynamic::array(folly::dynamic::object("tag", "not an int"));
  EXPECT_FALSE(fromDynamic(value, parsed));
}

TEST(LoomSnapshotTest, StoreLoadsOnlyInTheSameEnvironment) {
  freshDirectory("env");
  auto& store = LoomSnapshotStore::shared();
  store.setLaunchKey("home");
  store.save(sampleSnapshot(), "home");

  const auto hit = store.load("home", sampleEnv());
  ASSERT_TRUE(hit.has_value());
  EXPECT_EQ(hit->routeKey, "home");

  auto wider = sampleEnv();
  wider.width = 420;
  EXPECT_FALSE(store.load("home", wider).has_value());
  // The mismatched file is gone: the same route with the right environment still loads.
  EXPECT_TRUE(store.load("home", sampleEnv()).has_value());

  auto otherVersion = sampleEnv();
  otherVersion.appVersion = "2.0";
  EXPECT_FALSE(store.load("home", otherVersion).has_value());
  EXPECT_FALSE(store.load("unknown-launch", sampleEnv()).has_value());
}

TEST(LoomSnapshotTest, AnOlderSnapshotVersionIsAMiss) {
  freshDirectory("version-miss");
  auto& store = LoomSnapshotStore::shared();
  auto snapshot = sampleSnapshot("home");
  snapshot.version = 1; // written by the capture before the JS-number merge fix
  store.save(snapshot, "home");
  EXPECT_FALSE(store.load("home", sampleEnv()).has_value());
}

TEST(LoomSnapshotTest, StoreMissesAStaleSnapshot) {
  freshDirectory("stale");
  auto& store = LoomSnapshotStore::shared();
  auto snapshot = sampleSnapshot("notes");
  snapshot.capturedAtMs = snapshotNowMs() - 10'000;
  snapshot.maxAgeMs = 1;
  store.save(snapshot, "notes");
  EXPECT_FALSE(store.load("notes", sampleEnv()).has_value());
}

TEST(LoomSnapshotTest, StoreKeepsAtMostEightSnapshots) {
  const auto directory = freshDirectory("lru");
  auto& store = LoomSnapshotStore::shared();
  for (int i = 0; i < 9; i++) {
    auto snapshot = sampleSnapshot("route-" + std::to_string(i));
    store.save(snapshot, "route-" + std::to_string(i));
  }
  int files = 0;
  for (const auto& entry : std::filesystem::directory_iterator(directory)) {
    if (entry.path().extension() == ".json" && entry.path().filename() != "index.json") {
      files++;
    }
  }
  EXPECT_EQ(files, 8);
}

TEST(LoomSnapshotTest, TwoMismatchesDisableTheRouteAndHydrationResetsTheStreak) {
  freshDirectory("mismatch");
  auto& store = LoomSnapshotStore::shared();
  store.save(sampleSnapshot("shop"), "shop");
  store.recordMismatch("shop");
  EXPECT_TRUE(store.load("shop", sampleEnv()).has_value());
  store.recordHydrated("shop"); // a success resets the streak
  store.recordMismatch("shop");
  EXPECT_TRUE(store.load("shop", sampleEnv()).has_value());
  store.recordMismatch("shop");
  EXPECT_FALSE(store.load("shop", sampleEnv()).has_value());
  EXPECT_TRUE(store.disabled("shop"));
  // A capture does not revive a disabled route.
  store.save(sampleSnapshot("shop"), "shop");
  EXPECT_FALSE(store.load("shop", sampleEnv()).has_value());
}

TEST(LoomSnapshotTest, ANewAppVersionReEnablesADisabledRoute) {
  freshDirectory("version");
  auto& store = LoomSnapshotStore::shared();
  auto env = sampleEnv(); // app version 1.0
  store.setEnv(env);
  store.save(sampleSnapshot("home"), "home");
  store.recordMismatch("home");
  store.recordMismatch("home");
  EXPECT_TRUE(store.disabled("home"));

  auto next = env;
  next.appVersion = "2.0";
  // The route is enabled again, but its file was deleted when it was disabled: a normal launch.
  EXPECT_FALSE(store.load("home", next).has_value());
  EXPECT_FALSE(store.disabled("home"));

  // A capture under the new version stores a snapshot that loads.
  auto snapshot = sampleSnapshot("home");
  snapshot.appVersion = "2.0";
  store.save(snapshot, "home");
  const auto loaded = store.load("home", next);
  ASSERT_TRUE(loaded.has_value());
  EXPECT_EQ(loaded->appVersion, "2.0");
  // And a manual disable follows the same rule: disabled at 2.0, enabled again at 3.0.
  store.setEnv(next);
  store.disable("home");
  EXPECT_TRUE(store.disabled("home"));
  auto third = next;
  third.appVersion = "3.0";
  store.setEnv(third);
  EXPECT_FALSE(store.disabled("home"));
}

TEST(LoomSnapshotTest, ReplayRebuildsTheCapturedTree) {
  LoomRenderer source(1, testOperations());
  makeRoot(source);
  source.createNode(2, "RCTView", sizedProps(100));
  source.createNode(4, "RCTView", sizedProps(40));
  source.setChildren(2, {4});
  source.setChildren(1, {2});
  source.completeRoot(1, {2});

  const auto snapshot = source.exportSnapshot(1);
  ASSERT_EQ(snapshot.nodes.size(), 2u);
  ASSERT_EQ(snapshot.rootChildren, (std::vector<Tag>{2}));
  EXPECT_EQ(snapshot.nodes[0].componentName, "RCTView");
  EXPECT_EQ(snapshot.nodes[0].props["width"].asDouble(), 100.0);

  LoomRenderer replayed(2, testOperations());
  makeRoot(replayed);
  replayed.replaySnapshot(snapshot, LoomRenderer::kReplayTagOffset, 1);
  const auto offset = LoomRenderer::kReplayTagOffset;
  EXPECT_EQ(replayed.childrenOf(1), (std::vector<Tag>{2 + offset}));
  EXPECT_EQ(replayed.childrenOf(2 + offset), (std::vector<Tag>{4 + offset}));
  EXPECT_EQ(replayed.componentName(2 + offset), "RCTView");
  EXPECT_TRUE(replayed.takeHydrationMirror().has_value());
  EXPECT_FALSE(replayed.takeHydrationMirror().has_value()); // one take only
}

TEST(LoomSnapshotTest, ReplayOnAFreshRendererCreatesTheRootAndCommits) {
  std::vector<LoomMountBatch> batches;
  auto operations = testOperations();
  operations.applyBatch = [&batches](SurfaceId, LoomMountBatch next) {
    batches.push_back(std::move(next));
  };
  const auto snapshot = sampleSnapshot();
  LoomRenderer renderer(7, std::move(operations)); // no makeRoot: a fresh renderer, rootTag_ == 0
  renderer.replaySnapshot(snapshot, LoomRenderer::kReplayTagOffset, 7);
  const auto offset = LoomRenderer::kReplayTagOffset;
  EXPECT_EQ(renderer.rootTag(), 7);
  EXPECT_EQ(renderer.childrenOf(7), (std::vector<Tag>{2 + offset}));
  EXPECT_EQ(renderer.componentName(2 + offset), "RCTView");
  ASSERT_FALSE(batches.empty()); // the mount batch reached the host
  bool sawCreate = false;
  for (const auto& batch : batches) {
    for (const auto& operation : batch.operations) {
      if (const auto* create = std::get_if<DirectCreateOperation>(&operation);
          create != nullptr && create->tag == 2 + offset) {
        sawCreate = true;
      }
    }
  }
  EXPECT_TRUE(sawCreate);
  EXPECT_THROW(
      renderer.replaySnapshot(snapshot, offset, 0), std::runtime_error); // never silently again
}

TEST(LoomSnapshotTest, ABrokenSnapshotIsRejectedBeforeAnythingIsBuilt) {
  LoomRenderer renderer(1, testOperations());
  makeRoot(renderer);
  renderer.createNode(2, "RCTView", sizedProps(100));
  renderer.setChildren(1, {2});
  renderer.completeRoot(1, {2});

  // A child reference that is not part of the snapshot: rejected, and the root stays as it was.
  auto broken = source_snapshot();
  broken.nodes[0].children = {404};
  EXPECT_THROW(renderer.replaySnapshot(broken, LoomRenderer::kReplayTagOffset, 1), std::runtime_error);
  EXPECT_EQ(renderer.childrenOf(1), (std::vector<Tag>{2}));

  // A duplicate tag is equally rejected.
  auto duplicate = source_snapshot();
  duplicate.nodes[1].tag = duplicate.nodes[0].tag;
  EXPECT_THROW(renderer.replaySnapshot(duplicate, LoomRenderer::kReplayTagOffset, 1), std::runtime_error);
  EXPECT_EQ(renderer.childrenOf(1), (std::vector<Tag>{2}));
}

TEST(LoomSnapshotTest, EventOnAReplayedNodeIsDropped) {
  // A replayed node has no instance handle, so it never gets an event target: dispatching to it is
  // a no-op, not a crash and not a JS dispatch (the dispatcher is null in this test).
  LoomEventManager manager(nullptr);
  manager.registerTarget(1, 2 + LoomRenderer::kReplayTagOffset, nullptr);
  manager.dispatch(1, 2 + LoomRenderer::kReplayTagOffset, "topTouchStart", folly::dynamic::object());
  SUCCEED();
}

} // namespace facebook::react
