/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 * Licensed under the MIT license in the LICENSE file in the root directory.
 */
// LoomList controller tests: a real LoomRenderer and the real commit apply path, so every assertion is about the
// edits the host receives (create / props / insert / commit order), not about the core's internals.

#include <gtest/gtest.h>

#include <algorithm>
#include <deque>
#include <memory>
#include <string>
#include <type_traits>
#include <unordered_set>
#include <utility>
#include <variant>
#include <vector>

#include <folly/dynamic.h>
#include <react/renderer/loom/binding/LoomCommitApply.h>
#include <react/renderer/loom/core/LoomRenderer.h>
#include <react/renderer/loom/list/LoomListController.h>

namespace facebook::react {
namespace {

constexpr Tag kRoot = 1;
constexpr Tag kList = 2;

/** The first tag a native row instance can use (LoomListController.h `kListTagBase`). */
constexpr Tag kRowTagFloor = loom_list::kListTagBase;

class LoomListControllerTest : public ::testing::Test {
 protected:
  struct Event {
    Tag tag{0};
    std::string name;
    folly::dynamic payload;
  };

  struct OpInfo {
    enum class Kind { Create, Update, Insert, Remove, Layout, Delete } kind{Kind::Layout};
    Tag tag{0};
    Tag parent{0};
    const folly::dynamic* props{nullptr};
    std::string component;
    bool layoutable{true};
    size_t index{0};
    int batch{0};
    /** Position in host apply order (phase by phase), across the batches of the last `collect()`.. */
    size_t order{0};
  };

  void SetUp() override {
    LoomRenderer::NativeOperations operations;
    operations.applyBatch = [this](SurfaceId, LoomMountBatch batch) {
      batches_.push_back(std::move(batch));
    };
    operations.registerEventTarget = [](SurfaceId, Tag, InstanceHandle::Shared) {};
    operations.unregisterEventTarget = [](SurfaceId, Tag) {};
    operations.dispatchEvent = [this](
                                    SurfaceId,
                                    Tag tag,
                                    const std::string& name,
                                    folly::dynamic payload,
                                    RawEvent::Category,
                                    bool) {
      events_.push_back(Event{tag, name, std::move(payload)});
    };
    renderer_ = std::make_unique<LoomRenderer>(1, std::move(operations));
    renderer_->setConstraints(kCross, kViewport, kCross, kViewport);
    renderer_->createNode(kRoot, "Root", folly::dynamic::object());
    renderer_->createNode(
        kList,
        "RCTView",
        folly::dynamic::object("position", "absolute")("left", 0.0)("top", 0.0)("width", kCross)(
            "height", kViewport)("collapsable", false)("loomHold", true));
    renderer_->completeRoot(kRoot, {kList});
    batches_.clear();

    lists_ = std::make_shared<loom_list::ListManager>([this](std::function<void()> work) {
      submit(std::move(work));
    });
    state_.lists = lists_;

    rowTemplate_.nodes = {loom_commit::TemplateNode{
        .kind = loom_commit::TemplateNode::Element,
        .typeId = 0,
        .parentIndex = -1,
        .handleSource = 0,
        .flags = 0,
    }};
  }

  void TearDown() override {
    if (lists_ != nullptr) {
      lists_->forget({kList});
    }
    loom_list::ListInbox::get().remove(kList);
    state_.lists.reset();
    lists_.reset();
    renderer_.reset();
  }

  // ---- Wording helpers

  const std::string* keep(const std::string& value) {
    names_.push_back(value);
    return &names_.back();
  }

  loom_commit::Entry number(const char* key, double value) {
    loom_commit::Entry entry;
    entry.kind = loom_commit::Kind::Number;
    entry.number = value;
    entry.name = keep(key);
    return entry;
  }

  loom_commit::Entry truth(const char* key) {
    loom_commit::Entry entry;
    entry.kind = loom_commit::Kind::True;
    entry.name = keep(key);
    return entry;
  }

  loom_commit::Entry stringProp(const char* key, const std::string& value) {
    loom_commit::Entry entry;
    entry.kind = loom_commit::Kind::String;
    entry.name = keep(key);
    entry.text = keep(value);
    return entry;
  }

  loom_commit::ListRecord rowRecord(uint64_t key, std::vector<loom_commit::ListRecordNode> nodes) {
    loom_commit::ListRecord out;
    out.key = key;
    out.templateId = 1;
    out.tmpl = &rowTemplate_;
    out.nodes = std::move(nodes);
    return out;
  }

  static loom_commit::ListRecordNode rowNode(std::vector<loom_commit::Entry> props = {}) {
    loom_commit::ListRecordNode node;
    node.typeName = std::make_shared<const std::string>("RCTView");
    node.props = std::move(props);
    return node;
  }

  loom_commit::ListRecord record(
      uint64_t key,
      double height,
      const std::vector<loom_commit::Entry>& extra = {}) {
    loom_commit::ListRecord out;
    out.key = key;
    out.templateId = 1;
    out.tmpl = &rowTemplate_;
    loom_commit::ListRecordNode node;
    node.typeName = std::make_shared<const std::string>("RCTView");
    node.props.push_back(number("height", height));
    node.props.insert(node.props.end(), extra.begin(), extra.end());
    out.nodes.push_back(std::move(node));
    return out;
  }

  // ---- Commit pieces

  static loom_commit::ListOp configOp(const std::vector<double>& words) {
    loom_commit::ListOp op;
    op.code = loom_commit::Opcode::ListConfig;
    op.tag = kList;
    op.words = words;
    return op;
  }

  static loom_commit::ListOp spliceOp(
      uint32_t start,
      uint32_t deleteCount,
      const std::vector<uint64_t>& keys) {
    loom_commit::ListOp op;
    op.code = loom_commit::Opcode::ListSplice;
    op.tag = kList;
    op.start = start;
    op.deleteCount = deleteCount;
    for (const auto key : keys) {
      op.rows.push_back(loom_commit::ListOp::Row{key, 0, 0});
    }
    return op;
  }

  static loom_commit::ListOp recordsOp(std::vector<loom_commit::ListRecord> records) {
    loom_commit::ListOp op;
    op.code = loom_commit::Opcode::ListRecords;
    op.tag = kList;
    op.records = std::move(records);
    return op;
  }

  static loom_commit::ListOp commandOp(double command, double a, double b, double c) {
    loom_commit::ListOp op;
    op.code = loom_commit::Opcode::ListCommand;
    op.tag = kList;
    op.words = {command, a, b, c};
    return op;
  }

  /** Settings in the order LoomListController.cpp `makeConfig` / `configure` read them. */
  static std::vector<double> words(
      int kind = 0,
      int columns = 1,
      double gap = 0,
      double padStart = 0,
      double estimated = 64,
      bool alignEnd = false,
      bool nativeRows = true,
      bool reorderable = false,
      bool hold = true) {
    std::vector<double> w(22, 0.0);
    w[0] = kind;
    w[1] = columns;
    w[3] = gap;
    w[4] = padStart;
    w[8] = estimated;
    w[9] = alignEnd ? 1 : 0;
    w[10] = 1; // keepEdgesWarm
    w[11] = 1; // startThreshold
    w[12] = 1; // endThreshold
    w[15] = nativeRows ? 1 : 0;
    w[16] = reorderable ? 1 : 0;
    w[20] = -1; // no maintain-at-end
    w[21] = hold ? 1 : 0;
    return w;
  }

  /** Runs submitted worker work in order; a step that submits from inside itself runs after it returns, as the worker
   *  queue would. */
  void submit(std::function<void()> work) {
    ++submits_;
    if (submits_ > 5000) {
      // A step that keeps queueing itself never settles: stop the run so the test can say so.
      pending_.clear();
      return;
    }
    pending_.push_back(std::move(work));
    if (insideSubmit_) {
      return;
    }
    insideSubmit_ = true;
    while (!pending_.empty()) {
      auto next = std::move(pending_.front());
      pending_.erase(pending_.begin());
      next();
    }
    insideSubmit_ = false;
  }

  void process(std::vector<loom_commit::ListOp> ops) {
    loom_commit::Commit commit;
    commit.surface = kRoot;
    commit.listOps = std::move(ops);
    loom_commit::ApplyResult result;
    loom_commit::applyCommit(*renderer_, state_, commit, result, nullptr);
  }

  void publish(double offset, double velocity = 0) {
    loom_list::ListInbox::get().publish(kList, offset, velocity);
  }

  void clearCaptures() {
    batches_.clear();
    events_.clear();
  }

  // ---- Reading what the host received

  std::vector<OpInfo> hostOps(int batchIndex) const {
    std::vector<OpInfo> out;
    const auto& batch = batches_[batchIndex];
    size_t order = 0;
    for (size_t phase = 0; phase < LoomMountBatch::PhaseCount; ++phase) {
      for (const size_t index : batch.phaseOperationIndexes[phase]) {
        OpInfo info;
        info.batch = batchIndex;
        info.order = order++;
        std::visit(
            [&](const auto& typed) {
              using T = std::decay_t<decltype(typed)>;
              if constexpr (std::is_same_v<T, DirectCreateOperation>) {
                info.kind = OpInfo::Kind::Create;
                info.tag = typed.tag;
                info.props = &typed.props.get();
                info.component = typed.componentName;
                info.layoutable = typed.layoutable;
              } else if constexpr (std::is_same_v<T, DirectUpdatePropsOperation>) {
                info.kind = OpInfo::Kind::Update;
                info.tag = typed.tag;
                info.props = &typed.props;
              } else if constexpr (std::is_same_v<T, DirectInsertOperation>) {
                info.kind = OpInfo::Kind::Insert;
                info.tag = typed.tag;
                info.parent = typed.parentTag;
                info.index = typed.index;
              } else if constexpr (std::is_same_v<T, DirectRemoveOperation>) {
                info.kind = OpInfo::Kind::Remove;
                info.tag = typed.tag;
                info.parent = typed.parentTag;
                info.index = typed.index;
              } else if constexpr (std::is_same_v<T, DirectDeleteOperation>) {
                info.kind = OpInfo::Kind::Delete;
                info.tag = typed.tag;
              }
            },
            batch.operations[index]);
        out.push_back(std::move(info));
      }
    }
    return out;
  }

  std::vector<OpInfo> allOps() const {
    std::vector<OpInfo> out;
    for (int index = 0; index < static_cast<int>(batches_.size()); ++index) {
      auto ops = hostOps(index);
      for (auto& op : ops) {
        op.order = out.size();
        out.push_back(std::move(op));
      }
    }
    return out;
  }

  static bool propIsString(const folly::dynamic* props, const char* key, const char* value) {
    if (props == nullptr) {
      return false;
    }
    const auto* found = props->get_ptr(key);
    return found != nullptr && found->isString() && found->asString() == value;
  }

  static bool propIsFalse(const folly::dynamic* props, const char* key) {
    if (props == nullptr) {
      return false;
    }
    const auto* found = props->get_ptr(key);
    return found != nullptr && found->isBool() && !found->asBool();
  }

  /** Whether a row instance was ever shown (a pre-warmed spare created hidden and never shown is not a row). */
  bool rowShown(Tag tag) const {
    for (const auto& op : allOps()) {
      if (op.tag != tag) {
        continue;
      }
      if ((op.kind == OpInfo::Kind::Create || op.kind == OpInfo::Kind::Update) &&
          propIsString(op.props, "display", "flex")) {
        return true;
      }
    }
    return false;
  }

  /** The root tag whose placement starts at `top` (the row at that content position). */
  Tag rootTagAtTop(double top) const {
    Tag found = 0;
    for (const auto& op : allOps()) {
      if (op.tag < kRowTagFloor || op.props == nullptr || !propIsString(op.props, "display", "flex")) {
        continue;
      }
      const auto* value = op.props->get_ptr("top");
      if (value != nullptr && std::fabs(value->asDouble() - top) < 0.01) {
        found = op.tag;
      }
    }
    return found;
  }

  /** The root tags of the row instances the host created and showed, in creation order. */
  std::vector<Tag> createdRowTags() const {
    std::vector<Tag> tags;
    for (const auto& op : allOps()) {
      if (op.kind == OpInfo::Kind::Create && op.tag >= kRowTagFloor && rowShown(op.tag)) {
        tags.push_back(op.tag);
      }
    }
    return tags;
  }

  bool anyListUpdate(const char* key) const {
    for (const auto& op : allOps()) {
      if (op.kind == OpInfo::Kind::Update && op.tag == kList && op.props != nullptr &&
          op.props->get_ptr(key) != nullptr) {
        return true;
      }
    }
    return false;
  }

  const folly::dynamic* listUpdateProps(const char* key) const {
    return listUpdatePropsFor(kList, key);
  }

  const folly::dynamic* listUpdatePropsFor(Tag tag, const char* key) const {
    const folly::dynamic* found = nullptr;
    for (const auto& op : allOps()) {
      if (op.kind == OpInfo::Kind::Update && op.tag == tag && op.props != nullptr &&
          op.props->get_ptr(key) != nullptr) {
        found = op.props;
      }
    }
    return found;
  }

  bool anyEvent(const char* type) const {
    for (const auto& event : events_) {
      const auto* value = event.payload.get_ptr("type");
      if (value != nullptr && value->isString() && value->asString() == type) {
        return true;
      }
    }
    return false;
  }

  const folly::dynamic* eventOfType(const char* type) const {
    for (const auto& event : events_) {
      const auto* value = event.payload.get_ptr("type");
      if (value != nullptr && value->isString() && value->asString() == type) {
        return &event.payload;
      }
    }
    return nullptr;
  }

  static constexpr float kViewport = 200;
  static constexpr float kCross = 100;

  std::unique_ptr<LoomRenderer> renderer_;
  loom_commit::SurfaceState state_;
  std::shared_ptr<loom_list::ListManager> lists_;
  loom_commit::Template rowTemplate_;
  std::deque<std::string> names_;
  std::vector<LoomMountBatch> batches_;
  std::vector<Event> events_;
  std::vector<std::function<void()>> pending_;
  bool insideSubmit_{false};
  uint32_t submits_{0};
};

// ---------------------------------------------------------------------------------------------------------------
// The first frame: every row created once, placed before it is shown, and the hold released in the final commit.

TEST_F(LoomListControllerTest, FirstFrameCreatesPlacesAndShowsEachRowOnce) {
  process({
      configOp(words()),
      spliceOp(0, 0, {1, 2, 3, 4}),
      recordsOp({record(1, 40), record(2, 50), record(3, 60), record(4, 70)}),
  });

  const auto ops = allOps();
  const auto rowTags = createdRowTags();
  ASSERT_GE(rowTags.size(), 3u) << "the viewport and its prepare zone must be materialized";

  for (const Tag row : rowTags) {
    // The row is created hidden at its content, then shown by exactly one placement patch, then inserted: a view is
    // never drawn at a position with content that belongs somewhere else (plan 9.1).
    const OpInfo* create = nullptr;
    const OpInfo* show = nullptr;
    const OpInfo* insert = nullptr;
    for (const auto& op : ops) {
      if (op.tag != row) {
        continue;
      }
      if (op.kind == OpInfo::Kind::Create && create == nullptr) {
        create = &op;
      }
      if (show == nullptr && op.props != nullptr && propIsString(op.props, "display", "flex") &&
          op.props->get_ptr("left") != nullptr) {
        show = &op;
      }
      if (op.kind == OpInfo::Kind::Insert && op.parent == kList && insert == nullptr) {
        insert = &op;
      }
    }
    ASSERT_NE(create, nullptr) << "row " << row << " was never created";
    ASSERT_NE(show, nullptr) << "row " << row << " was never placed";
    ASSERT_NE(insert, nullptr) << "row " << row << " was never inserted into the list";
    EXPECT_EQ(create->component, "RCTView");
    EXPECT_TRUE(propIsString(create->props, "position", "absolute"));
    EXPECT_TRUE(propIsFalse(create->props, "collapsable")) << "a row root is positioned by the list host, never flattened";
    EXPECT_TRUE(show->props->get_ptr("top") != nullptr);
    EXPECT_TRUE(show->props->get_ptr("width") != nullptr);
    // Host apply order: the row is shown (created with its placement, or patched before the insert) before it is
    // inserted, so it never enters the hierarchy at a stale position.
    EXPECT_LE(create->order, show->order) << "placement cannot precede the create";
    EXPECT_LT(show->order, insert->order) << "the insert must carry the placed row";
  }

  // The first mount's hold is released exactly once, in a later commit than the creates: the first frame is shown
  // complete, never as an empty list that fills in.
  ASSERT_FALSE(batches_.empty());
  int firstHoldRelease = -1;
  for (const auto& op : ops) {
    if (op.kind == OpInfo::Kind::Update && op.tag == kList && propIsFalse(op.props, "loomHold")) {
      firstHoldRelease = static_cast<int>(op.batch);
      break;
    }
  }
  ASSERT_GE(firstHoldRelease, 0) << "loomHold must be released";
  EXPECT_GT(firstHoldRelease, 0) << "the release cannot be in the same batch as the creates";
  EXPECT_TRUE(listUpdateProps("loomContentSize") != nullptr);

  bool sawHoldFalse = false;
  for (const auto& op : ops) {
    if (op.kind == OpInfo::Kind::Update && op.tag == kList && propIsFalse(op.props, "loomHold")) {
      sawHoldFalse = true;
    }
  }
  EXPECT_TRUE(sawHoldFalse);
}

// A completed pull-to-refresh on the host comes back as the `refresh` list event the JS component turns into the
// app's refreshControl.props.onRefresh.
TEST_F(LoomListControllerTest, AHostRefreshPublishesTheRefreshEvent) {
  std::vector<uint64_t> keys;
  std::vector<loom_commit::ListRecord> records;
  for (uint64_t key = 1; key <= 5; ++key) {
    keys.push_back(key);
    records.push_back(record(key, 100));
  }
  process({configOp(words()), spliceOp(0, 0, keys), recordsOp(std::move(records))});
  events_.clear();
  loom_list::ListInbox::get().publishRefresh(kList);

  bool found = false;
  for (const auto& event : events_) {
    const auto* type = event.payload.isObject() ? event.payload.get_ptr("type") : nullptr;
    if (event.name == "topLoomListEvent" && type != nullptr && type->isString() && type->getString() == "refresh") {
      found = true;
    }
  }
  EXPECT_TRUE(found) << "the refresh event was not emitted";
}

// ---------------------------------------------------------------------------------------------------------------
// Pooling: a row that leaves is parked with display:none, and the next row of its type reuses its instance (no create).

TEST_F(LoomListControllerTest, ARowLeavingIsParkedAndItsInstanceIsReusedWithoutACreate) {
  std::vector<uint64_t> keys;
  std::vector<loom_commit::ListRecord> records;
  for (uint64_t key = 1; key <= 10; ++key) {
    keys.push_back(key);
    records.push_back(record(key, 100));
  }
  process({configOp(words()), spliceOp(0, 0, keys), recordsOp(std::move(records))});
  ASSERT_FALSE(createdRowTags().empty());

  clearCaptures();
  publish(300);
  Tag parked = 0;
  for (const auto& op : allOps()) {
    if (op.kind == OpInfo::Kind::Update && op.tag >= kRowTagFloor && propIsString(op.props, "display", "none")) {
      parked = op.tag;
    }
  }
  ASSERT_NE(parked, 0) << "the row that left the window must be parked with display:none";

  clearCaptures();
  publish(500);
  bool reused = false;
  bool created = false;
  for (const auto& op : allOps()) {
    if (op.tag != parked) {
      continue;
    }
    if (op.kind == OpInfo::Kind::Create) {
      created = true;
    }
    if (op.kind == OpInfo::Kind::Update && propIsString(op.props, "display", "flex") &&
        op.props->get_ptr("top") != nullptr) {
      reused = true;
    }
  }
  EXPECT_FALSE(created) << "a pooled instance must never be recreated";
  EXPECT_TRUE(reused) << "the parked instance must come back placed, in the same commit";
}

// ---------------------------------------------------------------------------------------------------------------
// Forgetting: deleting the list deletes every row (bound and pooled) and drops the list's inbox state.

TEST_F(LoomListControllerTest, DeletingTheListDeletesEveryRowAndForgetsTheController) {
  std::vector<uint64_t> keys;
  std::vector<loom_commit::ListRecord> records;
  for (uint64_t key = 1; key <= 10; ++key) {
    keys.push_back(key);
    records.push_back(record(key, 100));
  }
  process({configOp(words()), spliceOp(0, 0, keys), recordsOp(std::move(records))});
  publish(300); // park at least one instance, so pooled rows are covered too

  const auto rowTags = createdRowTags();
  ASSERT_FALSE(rowTags.empty());
  for (const Tag row : rowTags) {
    ASSERT_TRUE(renderer_->exists(row)) << "row " << row << " should be live";
  }

  ASSERT_TRUE(renderer_->removeChildTag(kRoot, kList));
  renderer_->completeRoot(kRoot, renderer_->childrenOf(kRoot));
  const auto dropped = renderer_->takeDroppedTags();
  ASSERT_NE(std::find(dropped.begin(), dropped.end(), kList), dropped.end());
  for (const Tag row : rowTags) {
    EXPECT_FALSE(renderer_->exists(row)) << "row " << row << " leaked past the list";
    EXPECT_NE(std::find(dropped.begin(), dropped.end(), row), dropped.end())
        << "row " << row << " was not reported as dropped";
  }

  loom_commit::forgetNodes(state_, dropped);
  submits_ = 0;
  publish(10);
  EXPECT_EQ(submits_, 0) << "a forgotten list still queued a worker step";
}

// ---------------------------------------------------------------------------------------------------------------
// First-mount hold: a visible row without a record keeps the list held; its record unblocks the jump and releases.

TEST_F(LoomListControllerTest, HoldIsReleasedOnlyWhenTheFirstFrameIsComplete) {
  // Key 2 is the second visible row; its record arrives in a later commit, as a jump's band request would.
  process({
      configOp(words()),
      spliceOp(0, 0, {1, 2, 3, 4}),
      recordsOp({record(1, 64), record(3, 64), record(4, 64)}),
  });

  EXPECT_TRUE(anyEvent("need")) << "the controller must ask JS for the missing record";
  const auto* need = eventOfType("need");
  ASSERT_NE(need, nullptr);
  bool askedForRow = false;
  for (const auto& key : *need->get_ptr("keys")) {
    if (key.asDouble() == 2) {
      askedForRow = true;
    }
  }
  EXPECT_TRUE(askedForRow);
  EXPECT_FALSE(anyListUpdate("loomHold")) << "a held list must not be released before its first frame is complete";
  EXPECT_FALSE(anyListUpdate("loomOffset")) << "a staged jump must not move the offset";

  clearCaptures();
  process({recordsOp({record(2, 64)})});
  EXPECT_TRUE(anyListUpdate("loomHold")) << "the record completes the first frame and must release the hold";
  EXPECT_TRUE(anyListUpdate("loomOffset")) << "the jump moves in the same commit that completes it";
  // The late row was bound and measured in this commit.
  EXPECT_FALSE(createdRowTags().empty());
}

// ---------------------------------------------------------------------------------------------------------------
// Drag: a drop emits the reorder; a data splice while dragging cancels the overlay, and the drop emits nothing.

TEST_F(LoomListControllerTest, DropEmitsTheReorderEvent) {
  process({
      configOp(words(0, 1, 0, 0, 64, false, true, /*reorderable*/ true)),
      spliceOp(0, 0, {1, 2, 3, 4, 5}),
      recordsOp({record(1, 100), record(2, 100), record(3, 100), record(4, 100), record(5, 100)}),
  });
  const Tag dragged = rootTagAtTop(0);
  ASSERT_NE(dragged, 0u) << "the anchor row is the first one on screen";

  clearCaptures();
  loom_list::ListInbox::get().publishDrag(kList, 1, static_cast<int>(dragged), 0);
  loom_list::ListInbox::get().publishDrag(kList, 2, static_cast<int>(dragged), 250);
  loom_list::ListInbox::get().publishDrag(kList, 3, static_cast<int>(dragged), 0);
  const auto* reorder = eventOfType("reorder");
  ASSERT_NE(reorder, nullptr) << "dropping a dragged row must report the new position";
  EXPECT_DOUBLE_EQ(reorder->get_ptr("key")->asDouble(), 1);
  EXPECT_EQ(reorder->get_ptr("from")->asInt(), 0);
  EXPECT_EQ(reorder->get_ptr("to")->asInt(), 1);
}

TEST_F(LoomListControllerTest, SpliceDuringADragCancelsTheOverlay) {
  process({
      configOp(words(0, 1, 0, 0, 64, false, true, /*reorderable*/ true)),
      spliceOp(0, 0, {1, 2, 3, 4, 5}),
      recordsOp({record(1, 100), record(2, 100), record(3, 100), record(4, 100), record(5, 100)}),
  });
  const Tag dragged = rootTagAtTop(0);
  ASSERT_NE(dragged, 0u) << "the anchor row is the first one on screen";

  clearCaptures();
  loom_list::ListInbox::get().publishDrag(kList, 1, static_cast<int>(dragged), 0);
  loom_list::ListInbox::get().publishDrag(kList, 2, static_cast<int>(dragged), 250);

  // The app's data changes mid-drag: the JS order wins and the overlay is cancelled (plan 18.5).
  process({spliceOp(0, 0, {99, 1, 2, 3, 4, 5})});
  clearCaptures();
  loom_list::ListInbox::get().publishDrag(kList, 3, static_cast<int>(dragged), 0);
  EXPECT_EQ(eventOfType("reorder"), nullptr) << "a cancelled drag must not report a reorder";
}

// ---------------------------------------------------------------------------------------------------------------
// Core-written host props go out as ordinary Updates on the list node: no JS view config is involved.

TEST_F(LoomListControllerTest, CoreWrittenHostPropsReachTheHostAsUpdates) {
  process({
      configOp(words()),
      spliceOp(0, 0, {1, 2, 3, 4}),
      recordsOp({record(1, 50), record(2, 50), record(3, 50), record(4, 50)}),
  });

  clearCaptures();
  process({commandOp(3, 50, 1, 0)}); // scrollToOffset(50, animated)
  const auto* animate = listUpdateProps("loomAnimateTo");
  ASSERT_NE(animate, nullptr) << "an animated near scroll must reach the host as loomAnimateTo";
  EXPECT_DOUBLE_EQ((*animate)["loomAnimateTo"][0].asDouble(), 50);

  clearCaptures();
  process({commandOp(5, 1, 0, 0)}); // scrollToStart(animated): the host animates, no jump
  EXPECT_TRUE(anyListUpdate("loomAnimateTo")) << "an animated scroll animates in the host";
  EXPECT_EQ(listUpdateProps("loomOffset"), nullptr) << "an animated scroll is not a jump";
  clearCaptures();
  process({commandOp(5, 0, 0, 0)}); // scrollToStart (not animated) is a jump
  EXPECT_TRUE(anyListUpdate("loomOffset")) << "an unanimated jump moves the offset in its batch";
}

// ---------------------------------------------------------------------------------------------------------------
// A tap on a native row is resolved natively to the pressable node and routed to the list's fiber.

TEST_F(LoomListControllerTest, ATapOnANativeRowEmitsThePressForItsNode) {
  const std::vector<loom_commit::Entry> handlers = {truth("onPress"), truth("onLongPress")};
  process({
      configOp(words()),
      spliceOp(0, 0, {1, 2, 3}),
      recordsOp({record(1, 100, handlers), record(2, 100, handlers), record(3, 100, handlers)}),
  });

  // The first row's placement is (0, 0) and its size is 100 x 100: a point inside it hits row index 0.
  clearCaptures();
  loom_list::ListInbox::get().publishPress(kList, 50, 50, false);
  const auto* press = eventOfType("press");
  ASSERT_NE(press, nullptr) << "a tap inside a native row must reach JS";
  EXPECT_DOUBLE_EQ(press->get_ptr("key")->asDouble(), 1);
  EXPECT_DOUBLE_EQ(press->get_ptr("node")->asDouble(), 0);
  EXPECT_EQ(press->get_ptr("kind")->asString(), "press");

  clearCaptures();
  loom_list::ListInbox::get().publishPress(kList, 50, 50, true);
  const auto* longPress = eventOfType("press");
  ASSERT_NE(longPress, nullptr);
  EXPECT_EQ(longPress->get_ptr("kind")->asString(), "longPress");

  // A point outside every row emits nothing.
  clearCaptures();
  loom_list::ListInbox::get().publishPress(kList, 500, 500, false);
  EXPECT_EQ(eventOfType("press"), nullptr);
}

// ---------------------------------------------------------------------------------------------------------------
// React rows: a cell that mounts after its key was attached is placed and measured; removing it prunes the mapping.

TEST_F(LoomListControllerTest, ACellThatMountsAfterItsRowAttachedIsPlaced) {
  process({
      configOp(words(0, 1, 0, 0, 64, false, /*nativeRows*/ false)),
      spliceOp(0, 0, {1, 2, 3}),
  });

  const auto* window = eventOfType("window");
  ASSERT_NE(window, nullptr) << "native must tell JS which cells it wants";
  EXPECT_EQ(window->get_ptr("keys")->size(), 3);

  // JS mounts the cells after the window event, then sends CMD_TOUCH.
  for (int i = 0; i < 3; ++i) {
    const Tag tag = static_cast<Tag>(10 + i);
    renderer_->createNode(
        tag,
        "RCTView",
        folly::dynamic::object("position", "absolute")("left", 0.0)("top", 0.0)("width", kCross)(
            "height", 50.0)("nativeID", "loomcell:" + std::to_string(i + 1))("collapsable", false));
    ASSERT_TRUE(renderer_->insertChildTag(kList, tag, 0));
  }
  renderer_->completeRoot(kRoot, renderer_->childrenOf(kRoot));

  clearCaptures();
  process({commandOp(7, 0, 0, 0)});
  for (int i = 0; i < 3; ++i) {
    const Tag tag = static_cast<Tag>(10 + i);
    bool placed = false;
    for (const auto& op : allOps()) {
      if (op.kind == OpInfo::Kind::Update && op.tag == tag &&
          propIsString(op.props, "display", "flex") && op.props->get_ptr("top") != nullptr) {
        placed = true;
      }
    }
    EXPECT_TRUE(placed) << "cell " << tag << " was never placed at its core position";
  }

  // Removing a cell prunes its placement; the same key mounting a new cell is placed again.
  ASSERT_TRUE(renderer_->removeChildTag(kList, 11));
  renderer_->completeRoot(kRoot, renderer_->childrenOf(kRoot));
  clearCaptures();
  process({commandOp(7, 0, 0, 0)});
  for (const auto& op : allOps()) {
    EXPECT_FALSE(op.kind == OpInfo::Kind::Update && op.tag == 11);
  }

  renderer_->createNode(
      20,
      "RCTView",
      folly::dynamic::object("position", "absolute")("left", 0.0)("top", 0.0)("width", kCross)(
          "height", 50.0)("nativeID", "loomcell:2")("collapsable", false));
  ASSERT_TRUE(renderer_->insertChildTag(kList, 20, 0));
  renderer_->completeRoot(kRoot, renderer_->childrenOf(kRoot));
  clearCaptures();
  process({commandOp(7, 0, 0, 0)});
  bool replaced = false;
  for (const auto& op : allOps()) {
    if (op.kind == OpInfo::Kind::Update && op.tag == 20 && propIsString(op.props, "display", "flex")) {
      replaced = true;
    }
  }
  EXPECT_TRUE(replaced) << "a cell that mounts later for an attached row must be placed";
}


// A chat that mixes native rows with React rows (a video now and then), anchored at the end: the first frame is held
// until the React rows' cells mount, then released complete.
TEST_F(LoomListControllerTest, AMixedEndAnchoredListReleasesItsFirstFrameAndReportsItsViewableRows) {
  // A long chat: every key is in the store, the records near the end (the band) come with the first commit.
  std::vector<uint64_t> keys;
  std::vector<loom_commit::ListRecord> records;
  for (uint64_t key = 1; key <= 5000; ++key) {
    keys.push_back(key);
    if (key <= 4960) {
      continue;
    }
    if (key % 3 == 1) {
      loom_commit::ListRecord react; // a React row: record without a template
      react.key = key;
      react.templateId = 0;
      records.push_back(std::move(react));
    } else {
      records.push_back(record(key, 100));
    }
  }
  auto cfg = words(0, 1, 0, 0, 90, /*alignEnd*/ true);
  cfg[20] = 0.1; // maintainScrollAtEnd
  process({configOp(cfg), spliceOp(0, 0, keys), recordsOp(std::move(records))});

  const auto* window = eventOfType("window");
  ASSERT_NE(window, nullptr) << "native must ask JS for the cells of its React rows";
  // JS mounts a cell for every key of the window event, then sends the touch.
  Tag next = 100;
  for (const auto& key : *window->get_ptr("keys")) {
    renderer_->createNode(
        next,
        "RCTView",
        folly::dynamic::object("position", "absolute")("left", 0.0)("top", 0.0)("width", kCross)(
            "height", 100.0)("nativeID", "loomcell:" + std::to_string(static_cast<int>(key.asDouble())))(
            "collapsable", false));
    ASSERT_TRUE(renderer_->insertChildTag(kList, next, 0));
    ++next;
  }
  renderer_->completeRoot(kRoot, renderer_->childrenOf(kRoot));
  process({commandOp(7, 0, 0, 0)});

  bool released = false;
  for (const auto& op : allOps()) {
    if (op.kind == OpInfo::Kind::Update && op.tag == kList && propIsFalse(op.props, "loomHold")) {
      released = true;
    }
  }
  EXPECT_TRUE(released) << "the held first frame must be released once every cell of the window is placed";

  // The viewable rows are reported although the step that found them took several plan rounds.
  size_t entered = 0;
  std::string seen;
  for (const auto& event : events_) {
    const auto* type = event.payload.get_ptr("type");
    seen += (type != nullptr && type->isString() ? type->asString() : std::string("?")) + " ";
    if (type != nullptr && type->isString() && type->asString() == "viewable") {
      entered += event.payload.get_ptr("entered")->size();
    }
  }
  EXPECT_GE(entered, 2u) << "the first viewable rows must reach the app; events: " << seen;
}

// A recycled React cell keeps its tag and gets a new nativeID when it is assigned to another item (plan 7.3). The list
// must follow the nativeID, or the new item has no cell and stays blank while the old key keeps pointing at the cell.
TEST_F(LoomListControllerTest, ARecycledCellIsPlacedForTheItemItIsAssignedTo) {
  process({
      configOp(words(0, 1, 0, 0, 50, false, /*nativeRows*/ false)),
      spliceOp(0, 0, {1, 2, 3, 4}),
  });
  ASSERT_NE(eventOfType("window"), nullptr);
  for (int i = 0; i < 3; ++i) {
    const Tag tag = static_cast<Tag>(10 + i);
    renderer_->createNode(
        tag,
        "RCTView",
        folly::dynamic::object("position", "absolute")("left", 0.0)("top", 0.0)("width", kCross)(
            "height", 50.0)("nativeID", "loomcell:" + std::to_string(i + 1))("collapsable", false));
    ASSERT_TRUE(renderer_->insertChildTag(kList, tag, 0));
  }
  renderer_->completeRoot(kRoot, renderer_->childrenOf(kRoot));
  process({commandOp(7, 0, 0, 0)});

  // The cell of key 1 is reassigned to key 4 (same tag, new nativeID).
  renderer_->cloneNodeWithNewProps(10, folly::dynamic::object("nativeID", "loomcell:4"));
  renderer_->completeRoot(kRoot, renderer_->childrenOf(kRoot));
  clearCaptures();
  process({commandOp(7, 0, 0, 0)});

  double top = -1;
  for (const auto& op : allOps()) {
    if (op.tag == 10 && op.props != nullptr && op.props->get_ptr("top") != nullptr) {
      top = op.props->get_ptr("top")->asDouble();
    }
  }
  EXPECT_DOUBLE_EQ(top, 150.0) << "the cell now holding key 4 must be placed where key 4 is";
}

// ---------------------------------------------------------------------------------------------------------------
// A splice that replaces every row is a new data set: the anchor goes to the start (or the end for a chat), not to
// whatever index the old anchor happened to land on (plan 13).

TEST_F(LoomListControllerTest, ReplacingTheWholeDataSetResetsTheAnchorToTheStart) {
  std::vector<uint64_t> keys;
  std::vector<loom_commit::ListRecord> records;
  for (uint64_t key = 1; key <= 4; ++key) {
    keys.push_back(key);
    records.push_back(record(key, 50));
  }
  process({configOp(words()), spliceOp(0, 0, keys), recordsOp(std::move(records))});
  publish(100); // the anchor is somewhere in the middle now

  std::vector<uint64_t> next;
  std::vector<loom_commit::ListRecord> nextRecords;
  for (uint64_t key = 11; key <= 16; ++key) {
    next.push_back(key);
    nextRecords.push_back(record(key, 50));
  }
  clearCaptures();
  process({spliceOp(0, 4, next), recordsOp(std::move(nextRecords))});
  const auto* offset = listUpdateProps("loomOffset");
  ASSERT_NE(offset, nullptr) << "a new data set must move the list to its start";
  EXPECT_DOUBLE_EQ((*offset)["loomOffset"][0].asDouble(), 0);
}

TEST_F(LoomListControllerTest, ReplacingTheWholeDataSetResetsTheAnchorToTheEndForChat) {
  std::vector<uint64_t> keys;
  std::vector<loom_commit::ListRecord> records;
  for (uint64_t key = 1; key <= 10; ++key) {
    keys.push_back(key);
    records.push_back(record(key, 50));
  }
  process({
      configOp(words(0, 1, 0, 0, 64, /*alignEnd*/ true)),
      spliceOp(0, 0, keys),
      recordsOp(std::move(records)),
  });

  std::vector<uint64_t> next;
  std::vector<loom_commit::ListRecord> nextRecords;
  for (uint64_t key = 11; key <= 16; ++key) {
    next.push_back(key);
    nextRecords.push_back(record(key, 50));
  }
  clearCaptures();
  process({spliceOp(0, 10, next), recordsOp(std::move(nextRecords))});
  const auto* offset = listUpdateProps("loomOffset");
  ASSERT_NE(offset, nullptr) << "a chat jumps to the end of its new data set";
  // The jump lands at the end of the content the core has placed (rows above the anchor are still estimates there),
  // not at the index the old anchor happened to land on.
  const auto content = (*offset)["loomContentSize"].asDouble();
  const auto target = (*offset)["loomOffset"][0].asDouble();
  EXPECT_DOUBLE_EQ(target, std::max(0.0, content - kViewport));
  EXPECT_GT(target, 0.0) << "an end-aligned list must not reset to the start";
}

// ---------------------------------------------------------------------------------------------------------------
// View-count parity (standing rule): a native row adds the same host views Fabric's equivalent tree would; a node
// that Fabric flattens below the row root is flattened here too.

TEST_F(LoomListControllerTest, NativeRowCreatesTheSameHostViewsAsTheEquivalentTree) {
  loom_commit::TemplateNode root;
  root.kind = loom_commit::TemplateNode::Element;
  root.parentIndex = -1;
  loom_commit::TemplateNode flushable; // layout props only: Fabric flattens it
  flushable.kind = loom_commit::TemplateNode::Element;
  flushable.parentIndex = 0;
  loom_commit::TemplateNode painted; // a paint prop keeps a view
  painted.kind = loom_commit::TemplateNode::Element;
  painted.parentIndex = 0;
  rowTemplate_.nodes = {root, flushable, painted};

  std::vector<loom_commit::ListRecordNode> nodes;
  nodes.push_back(rowNode({number("height", 50)}));
  nodes.push_back(rowNode({number("height", 10)}));
  nodes.push_back(rowNode({stringProp("backgroundColor", "red")}));
  process({configOp(words()), spliceOp(0, 0, {1}), recordsOp({rowRecord(1, std::move(nodes))})});

  // The row's host views: the root and the painted child; the layout-only child is flattened.
  // The row's own view subtree: the shown root and its template nodes (node i is at root + 2i; the sample row has
  // three nodes). A pre-warmed spare has a root of its own and is not part of this row.
  std::vector<Tag> shownRoots;
  for (const auto& op : allOps()) {
    if (op.kind == OpInfo::Kind::Create && op.tag >= kRowTagFloor && rowShown(op.tag)) {
      shownRoots.push_back(op.tag);
    }
  }
  std::unordered_set<Tag> rowViews;
  for (const auto& op : allOps()) {
    if (op.kind != OpInfo::Kind::Create || op.tag < kRowTagFloor || !op.layoutable) {
      continue;
    }
    for (const Tag root : shownRoots) {
      if (op.tag >= root && op.tag < root + 6) {
        rowViews.insert(op.tag);
      }
    }
  }
  EXPECT_EQ(rowViews.size(), 2u) << "root + painted child; the layout-only child must not add a view";

  // The same tree built directly, the way Fabric would: root (collapsable false), a layout-only child, a painted child.
  clearCaptures();
  renderer_->createNode(
      30,
      "RCTView",
      folly::dynamic::object("position", "absolute")("left", 0.0)("top", 0.0)("width", kCross)(
          "height", 50.0)("collapsable", false));
  renderer_->createNode(31, "RCTView", folly::dynamic::object("height", 10.0));
  renderer_->createNode(32, "RCTView", folly::dynamic::object("backgroundColor", "red"));
  ASSERT_TRUE(renderer_->insertChildTag(30, 31, 0));
  ASSERT_TRUE(renderer_->insertChildTag(30, 32, 0));
  ASSERT_TRUE(renderer_->insertChildTag(kRoot, 30, 0));
  renderer_->completeRoot(kRoot, renderer_->childrenOf(kRoot));

  std::unordered_set<Tag> plainViews;
  for (const auto& op : allOps()) {
    if (op.kind == OpInfo::Kind::Create && op.tag >= 30 && op.tag <= 32 && op.layoutable) {
      plainViews.insert(op.tag);
    }
  }
  EXPECT_EQ(plainViews.size(), rowViews.size()) << "the row must not keep more views than the equivalent tree";
  EXPECT_TRUE(plainViews.count(30) != 0);
  EXPECT_TRUE(plainViews.count(32) != 0);
  EXPECT_TRUE(plainViews.count(31) == 0) << "Fabric flattens the same layout-only child";
}

// ---------------------------------------------------------------------------------------------------------------
// A native-only list tells JS its window once (empty), so a component that guessed the first window clears it.

TEST_F(LoomListControllerTest, ANativeOnlyListSendsAnEmptyWindowOnce) {
  process({
      configOp(words()),
      spliceOp(0, 0, {1, 2, 3}),
      recordsOp({record(1, 50), record(2, 50), record(3, 50)}),
  });
  int windows = 0;
  for (const auto& event : events_) {
    if (event.payload.get_ptr("type") != nullptr && event.payload["type"].asString() == "window") {
      windows++;
      EXPECT_EQ(event.payload["keys"].size(), 0) << "a native row must not be asked to mount as a React cell";
    }
  }
  EXPECT_EQ(windows, 1) << "the first step must tell JS the window even when it is empty";

  clearCaptures();
  process({commandOp(7, 0, 0, 0)}); // the controller's touch step
  EXPECT_FALSE(anyEvent("window")) << "an unchanged window is not sent again";
}

// ---------------------------------------------------------------------------------------------------------------
// initialScrollIndex with mixed row heights: the anchor row is centered in the first complete frame.

TEST_F(LoomListControllerTest, InitialIndexCentersItsRowWithMixedHeights) {
  constexpr uint32_t kCount = 1000;
  constexpr uint32_t kAnchor = 500; // zero-based
  const auto heightOf = [](uint32_t index) { return static_cast<double>(40 + ((index + 1) % 50)); };

  std::vector<uint64_t> keys;
  std::vector<loom_commit::ListRecord> records;
  for (uint32_t i = 0; i < kCount; i++) {
    keys.push_back(i + 1);
    const bool nearAnchor = i + 24 >= kAnchor && i <= kAnchor + 24;
    const bool edge = i < 17 || i + 17 >= kCount;
    if (nearAnchor || edge) {
      records.push_back(record(i + 1, heightOf(i)));
    }
  }
  process({
      configOp(words()),
      spliceOp(0, 0, keys),
      recordsOp(std::move(records)),
      commandOp(1, kAnchor, 1 /* center */, 0),
  });

  // The anchor row's create carries its record height; its placement has the content `top`.
  const double anchorHeight = heightOf(kAnchor);
  Tag anchorRow = 0;
  for (const auto& op : allOps()) {
    if (op.kind == OpInfo::Kind::Create && op.tag >= kRowTagFloor && op.props != nullptr) {
      const auto* height = op.props->get_ptr("height");
      if (height != nullptr && height->isNumber() && height->asDouble() == anchorHeight) {
        anchorRow = op.tag;
      }
    }
  }
  ASSERT_NE(anchorRow, 0u) << "the anchor row must be one of the created rows";
  const folly::dynamic* top = nullptr;
  for (const auto& op : allOps()) {
    if (op.kind == OpInfo::Kind::Update && op.tag == anchorRow && op.props != nullptr &&
        op.props->get_ptr("top") != nullptr) {
      top = op.props;
    }
  }
  ASSERT_NE(top, nullptr) << "the anchor row must be placed";
  const auto* offset = listUpdateProps("loomOffset");
  ASSERT_NE(offset, nullptr) << "a jump to the initial index must set the offset";
  const double target = (*offset)["loomOffset"][0].asDouble();
  const double rowTop = (*top)["top"].asDouble();
  EXPECT_NEAR(rowTop - target, (kViewport - anchorHeight) / 2.0, 1.0)
      << "the anchor row must be centered in the first complete frame (top " << rowTop << ", offset " << target << ")";
}

// ---------------------------------------------------------------------------------------------------------------
// The bench-only stale-frame check data: placements and content versions, and nothing without the flag.

TEST_F(LoomListControllerTest, TestHooksPublishPlacementsAndContentVersions) {
  auto cfg = words();
  cfg.push_back(1); // word 22: test hooks
  process({
      configOp(cfg),
      spliceOp(0, 0, {1, 2, 3}),
      recordsOp({record(1, 50), record(2, 50), record(3, 50)}),
  });
  const auto* rows = listUpdateProps("loomRows");
  ASSERT_NE(rows, nullptr) << "the flag must publish the rows";
  ASSERT_GT((*rows)["loomRows"].size(), 0);
  auto entryFor = [&](uint64_t key) -> const folly::dynamic* {
    for (const auto& entry : (*rows)["loomRows"]) {
      if (entry.size() >= 5 && entry[1].asDouble() == static_cast<double>(key)) {
        return &entry;
      }
    }
    return nullptr;
  };
  const auto* first = entryFor(1);
  ASSERT_NE(first, nullptr);
  EXPECT_EQ((*first)[4].asInt(), 0) << "a freshly bound row has version 0";

  // A record change rebinds the row: its content version goes up.
  clearCaptures();
  process({recordsOp({record(1, 70)})});
  const auto* after = listUpdateProps("loomRows");
  ASSERT_NE(after, nullptr);
  bool bumped = false;
  for (const auto& entry : (*after)["loomRows"]) {
    if (entry.size() >= 5 && entry[1].asDouble() == 1 && entry[4].asInt() == 1) {
      bumped = true;
    }
  }
  EXPECT_TRUE(bumped) << "a rebind must bump the row's content version";

  // Without the flag nothing is published.
  LoomListControllerTest::TearDown();
  SetUp();
  process({
      configOp(words()),
      spliceOp(0, 0, {1, 2, 3}),
      recordsOp({record(1, 50), record(2, 50), record(3, 50)}),
  });
  EXPECT_EQ(listUpdateProps("loomRows"), nullptr);
}

// ---------------------------------------------------------------------------------------------------------------
// The bench blank metric: a visible row still waiting for its size counts as blank until its record arrives.

TEST_F(LoomListControllerTest, TestHooksReportBlankPixelsForVisiblePendingRows) {
  auto cfg = words();
  cfg.push_back(1);
  process({
      configOp(cfg),
      spliceOp(0, 0, {1, 2, 3, 4}),
      recordsOp({record(1, 50), record(3, 50), record(4, 50)}), // key 2 (a visible row) is missing
  });
  const auto* blank = listUpdateProps("loomBlank");
  ASSERT_NE(blank, nullptr);
  EXPECT_GT((*blank)["loomBlank"].asDouble(), 0.0) << "a visible row without a size is blank";

  clearCaptures();
  process({recordsOp({record(2, 50)})});
  const auto* after = listUpdateProps("loomBlank");
  ASSERT_NE(after, nullptr);
  EXPECT_DOUBLE_EQ((*after)["loomBlank"].asDouble(), 0.0) << "once measured, the row is no longer blank";
}

// ---------------------------------------------------------------------------------------------------------------
// Animated scrolls (plan 9.1): a close target is one host animation to its exact offset; a far target jumps
// (staged) to one viewport before it, prepares the destination, then animates the last viewport.

TEST_F(LoomListControllerTest, AnimatedCloseScrollAnimatesToTheExactOffset) {
  std::vector<uint64_t> keys;
  std::vector<loom_commit::ListRecord> records;
  for (uint64_t key = 1; key <= 100; ++key) {
    keys.push_back(key);
    records.push_back(record(key, 50));
  }
  process({configOp(words()), spliceOp(0, 0, keys), recordsOp(std::move(records))});
  clearCaptures();
  process({commandOp(1, 3, /*center*/ 1 | 8, 0)});

  const auto* animate = listUpdateProps("loomAnimateTo");
  ASSERT_NE(animate, nullptr) << "a close animated scroll is a host animation";
  EXPECT_EQ(listUpdateProps("loomOffset"), nullptr) << "no jump for a close target";
  // Row index 3 (key 4) is 150 in content coordinates and its size is 50: centered -> offset = 150 - 75. Its
  // placement was established in the first frame (checked by the earlier frame tests).
  EXPECT_DOUBLE_EQ((*animate)["loomAnimateTo"][0].asDouble(), 75.0);
}

TEST_F(LoomListControllerTest, AnimatedFarScrollJumpsOneWindowThenAnimatesTheLast) {
  std::vector<uint64_t> keys;
  std::vector<loom_commit::ListRecord> records;
  for (uint64_t key = 1; key <= 1000; ++key) {
    keys.push_back(key);
    records.push_back(record(key, 50));
  }
  process({configOp(words()), spliceOp(0, 0, keys), recordsOp(std::move(records))});
  clearCaptures();
  process({commandOp(1, 500, /*start*/ 8, 0)});

  // The pre-jump lands one viewport (4 rows at 50) before the target: 496 * 50, up to the measured correction.
  const auto* jump = listUpdateProps("loomOffset");
  ASSERT_NE(jump, nullptr) << "a far animated scroll first jumps to the window before the target";
  const double preOffset = (*jump)["loomOffset"][0].asDouble();
  EXPECT_GT(preOffset, 24800.0 - 2.0 * kViewport) << "the pre-jump is near one viewport before the target";
  EXPECT_LT(preOffset, 25000.0 - 0.5 * kViewport) << "the pre-jump stops before the target's viewport";
  EXPECT_EQ(listUpdateProps("loomAnimateTo"), nullptr) << "the animation waits for the host to apply the pre-jump";

  // The host applies the pre-jump and publishes it; the next step animates the last viewport, exactly onto the
  // destination row's placement (the core corrects the estimate as the rows are measured).
  std::vector<double> commandTops;
  for (const auto& op : allOps()) {
    if (op.kind == OpInfo::Kind::Update && op.props != nullptr && op.props->get_ptr("top") != nullptr) {
      commandTops.push_back(op.props->get_ptr("top")->asDouble());
    }
  }
  clearCaptures();
  publish(preOffset);
  const auto* animate = listUpdateProps("loomAnimateTo");
  ASSERT_NE(animate, nullptr) << "the last viewport is animated in the host";
  const double target = (*animate)["loomAnimateTo"][0].asDouble();
  EXPECT_GT(target, preOffset) << "the animation moves forward";
  EXPECT_LT(target, preOffset + 2.0 * kViewport) << "it animates the last viewport, not the whole distance";
  EXPECT_EQ(listUpdateProps("loomOffset"), nullptr) << "no second jump";
  bool targetPlaced = false;
  for (const double top : commandTops) {
    if (std::fabs(top - target) < 0.01) {
      targetPlaced = true;
    }
  }
  EXPECT_TRUE(targetPlaced) << "the destination row is attached at the animated offset";
}

// A staged jump whose cross size changes mid-stage must still release: a horizontal list whose height settles after
// mount re-measures its rows at the new cross size instead of waiting forever (the controller's staged reconcile).
// The staged cross-size fix (3244021): a horizontal list whose cross axis changes while a staged frame is open must
// re-measure the rows bound at the old cross and release the jump. The test hook stops the jump's first step after one
// plan round, so the height change lands between rounds, as it does when the outer layout settles after mount.
TEST_F(LoomListControllerTest, AStagedJumpReleasesWhenTheCrossSizeChangesMidStage) {
  std::vector<uint64_t> keys;
  for (uint64_t key = 1; key <= 1000; ++key) {
    keys.push_back(key);
  }
  std::vector<loom_commit::ListRecord> initial;
  for (uint64_t key = 1; key <= 30; ++key) {
    // A horizontal row: the main-axis size is its width; the placement owns its height (the cross).
    initial.push_back(record(key, 50, {number("width", 100.0)}));
  }
  std::vector<loom_commit::ListRecord> destination;
  for (uint64_t key = 450; key <= 550; ++key) {
    destination.push_back(record(key, 50, {number("width", 100.0)}));
  }
  auto horizontal = words();
  horizontal.resize(23, 0.0);
  horizontal[13] = 1; // horizontal
  horizontal[22] = 1; // test hooks: the controller honours testStopAfterRounds
  process({configOp(horizontal), spliceOp(0, 0, keys), recordsOp(std::move(initial))});
  process({recordsOp(std::move(destination))});

  loom_list::ListController::testStopAfterRounds.store(1);
  clearCaptures();
  process({commandOp(1, 500, /*start*/ 0, 0)});
  loom_list::ListController::testStopAfterRounds.store(0);
  // One round ran: the destination rows are placed and bound at the old cross, and the jump is still staged.
  EXPECT_EQ(listUpdateProps("loomOffset"), nullptr) << "the stopped step must not release the jump";

  // The list's height is this horizontal list's cross axis; it settles while the jump is staged.
  renderer_->cloneNodeWithNewProps(kList, folly::dynamic::object("height", 500.0));
  renderer_->completeRoot(kRoot, {kList});

  // The next step must re-measure the bound rows at the new cross and release the jump. Without the staged reconcile
  // the rows stay pending at the new width and no offset ever reaches the host.
  publish(0);
  const auto* jump = listUpdateProps("loomOffset");
  ASSERT_NE(jump, nullptr) << "the staged jump must release after a cross-size change";
  EXPECT_GT((*jump)["loomOffset"][0].asDouble(), 40000.0);
}

// ---------------------------------------------------------------------------------------------------------------
// Remembered average sizes (plan 9.2): one measured average per listId carries to the next mount as its estimate.

TEST_F(LoomListControllerTest, RememberedAverageCarriesToTheNextMount) {
  auto cfg = words();
  cfg[19] = 424242; // listId
  std::vector<uint64_t> keys;
  std::vector<loom_commit::ListRecord> records;
  for (uint64_t key = 1; key <= 10; ++key) {
    keys.push_back(key);
    records.push_back(record(key, 50));
  }
  process({configOp(cfg), spliceOp(0, 0, keys), recordsOp(std::move(records))});
  // The mount measured rows of 50; forgetting the list stores the average for its listId.
  state_.lists->forget({kList});
  loom_list::ListInbox::get().remove(kList);

  // A second list with the same listId and the default estimate (64): its layout must use the remembered 50.
  renderer_->createNode(
      3,
      "RCTView",
      folly::dynamic::object("position", "absolute")("left", 0.0)("top", 0.0)("width", kCross)(
          "height", kViewport)("collapsable", false));
  ASSERT_TRUE(renderer_->insertChildTag(kRoot, 3, 0));
  renderer_->completeRoot(kRoot, renderer_->childrenOf(kRoot));

  auto manager = std::make_shared<loom_list::ListManager>([](std::function<void()> work) { work(); });
  loom_commit::SurfaceState state;
  state.lists = manager;
  auto cfg2 = words();
  cfg2[19] = 424242;
  loom_commit::ListOp configOp2;
  configOp2.code = loom_commit::Opcode::ListConfig;
  configOp2.tag = 3;
  configOp2.words = cfg2;
  loom_commit::ListOp spliceOp2;
  spliceOp2.code = loom_commit::Opcode::ListSplice;
  spliceOp2.tag = 3;
  spliceOp2.start = 0;
  spliceOp2.deleteCount = 0;
  for (uint64_t key = 1000; key < 1100; ++key) {
    spliceOp2.rows.push_back(loom_commit::ListOp::Row{key, 0, 0});
  }
  loom_commit::Commit commit;
  commit.surface = kRoot;
  commit.listOps = {configOp2, spliceOp2};

  clearCaptures();
  loom_commit::ApplyResult result;
  loom_commit::applyCommit(*renderer_, state, commit, result, nullptr);
  const auto* content = listUpdatePropsFor(3, "loomContentSize");
  ASSERT_NE(content, nullptr) << "the second list must plan its first frame";
  const double size = (*content)["loomContentSize"].asDouble();
  // 100 rows at the remembered 50, not at the default 64 (6400).
  EXPECT_GT(size, 4500);
  EXPECT_LT(size, 5500);

  manager->forget({3});
  loom_list::ListInbox::get().remove(3);
}

// ---------------------------------------------------------------------------------------------------------------
// Pool pre-warm (plan 7.5): after the first frame, spare instances are created in idle steps, so scrolling rebinds
// instead of creating.

TEST_F(LoomListControllerTest, PoolPrewarmCreatesHiddenSparesThatScrollingReuses) {
  std::vector<uint64_t> keys;
  std::vector<loom_commit::ListRecord> records;
  for (uint64_t key = 1; key <= 10; ++key) {
    keys.push_back(key);
    records.push_back(record(key, 100));
  }
  auto cfg = words();
  cfg[8] = 100; // the estimate matches the rows: the first frame releases nothing, so the pool starts empty
  process({configOp(cfg), spliceOp(0, 0, keys), recordsOp(std::move(records))});

  // Instances created hidden and never shown in the first frame are the pre-warmed spares.
  std::vector<Tag> spares;
  for (const auto& op : allOps()) {
    if (op.kind == OpInfo::Kind::Create && op.tag >= kRowTagFloor && propIsString(op.props, "display", "none")) {
      bool shown = false;
      for (const auto& other : allOps()) {
        if (other.kind == OpInfo::Kind::Update && other.tag == op.tag && propIsString(other.props, "display", "flex")) {
          shown = true;
        }
      }
      if (!shown) {
        spares.push_back(op.tag);
      }
    }
  }
  ASSERT_FALSE(spares.empty()) << "the first frame must pre-warm spare instances";

  clearCaptures();
  publish(300); // the window moves; new rows enter and must come from the pool
  for (const Tag spare : spares) {
    bool reused = false;
    bool recreated = false;
    for (const auto& op : allOps()) {
      if (op.tag != spare) {
        continue;
      }
      if (op.kind == OpInfo::Kind::Create) {
        recreated = true;
      }
      if (op.kind == OpInfo::Kind::Update && propIsString(op.props, "display", "flex") &&
          op.props->get_ptr("top") != nullptr) {
        reused = true;
      }
    }
    EXPECT_FALSE(recreated) << "spare " << spare << " was created again";
    EXPECT_TRUE(reused) << "spare " << spare << " was not shown by scrolling";
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The per-frame apply budget (plan 8.1): visible rows always go in; prepare rows fill the rest, nearest first, and
// the remainder follows in later steps (the controller re-queues itself).

TEST_F(LoomListControllerTest, ApplyBudgetNeverDefersVisibleRows) {
  auto host = loom_list::ListInbox::get().add(kList);
  host->budgetUs.store(1000);
  host->costCreate.store(30000);
  host->costPatch.store(30000);
  host->costAttach.store(30000);
  std::vector<uint64_t> keys;
  std::vector<loom_commit::ListRecord> records;
  for (uint64_t key = 1; key <= 20; ++key) {
    keys.push_back(key);
    records.push_back(record(key, 100));
  }
  auto cfg = words();
  cfg[8] = 100;
  process({configOp(cfg), spliceOp(0, 0, keys), recordsOp(std::move(records))});

  // The first batch that shows rows must show every visible row (tops below the viewport) and no prepare row.
  int firstShowBatch = -1;
  std::vector<double> firstTops;
  for (int batch = 0; batch < static_cast<int>(batches_.size()); batch++) {
    std::vector<double> tops;
    for (const auto& op : hostOps(batch)) {
      if ((op.kind == OpInfo::Kind::Create || op.kind == OpInfo::Kind::Update) && op.tag >= kRowTagFloor &&
          op.props != nullptr && op.props->get_ptr("top") != nullptr &&
          propIsString(op.props, "display", "flex")) {
        tops.push_back(op.props->get_ptr("top")->asDouble());
      }
    }
    if (!tops.empty()) {
      firstShowBatch = batch;
      firstTops = tops;
      break;
    }
  }
  ASSERT_GE(firstShowBatch, 0) << "some rows must be shown";
  EXPECT_EQ(firstTops.size(), 2u) << "only the two visible rows (0 and 100) fit the budget";
  EXPECT_NE(std::find(firstTops.begin(), firstTops.end(), 0.0), firstTops.end());
  EXPECT_NE(std::find(firstTops.begin(), firstTops.end(), 100.0), firstTops.end());
  EXPECT_EQ(std::find_if(firstTops.begin(), firstTops.end(), [](double top) { return top >= 200.0; }), firstTops.end())
      << "prepare rows wait for later steps";

  // The follow-up steps still attach the prepare rows.
  bool prepareShown = false;
  for (const auto& op : allOps()) {
    if (op.kind == OpInfo::Kind::Update && op.props != nullptr && op.props->get_ptr("top") != nullptr &&
        propIsString(op.props, "display", "flex") && op.props->get_ptr("top")->asDouble() >= 200.0) {
      prepareShown = true;
    }
  }
  EXPECT_TRUE(prepareShown) << "the budget defers prepare rows, it does not drop them";
}

// A row costs the UI thread one op per template node, not one op: a 10-node row of 120 us ops is 1.2 ms, over a 1 ms
// budget, so the first frame shows the visible rows and the prepare zone follows in later steps.
TEST_F(LoomListControllerTest, ApplyBudgetChargesARowForEveryNodeOfItsTemplate) {
  auto host = loom_list::ListInbox::get().add(kList);
  host->budgetUs.store(1000);
  host->costCreate.store(80);
  host->costPatch.store(20);
  host->costAttach.store(20);

  loom_commit::TemplateNode root;
  root.kind = loom_commit::TemplateNode::Element;
  root.parentIndex = -1;
  rowTemplate_.nodes = {root};
  for (int i = 1; i < 10; ++i) {
    loom_commit::TemplateNode child;
    child.kind = loom_commit::TemplateNode::Element;
    child.parentIndex = 0;
    rowTemplate_.nodes.push_back(child);
  }
  std::vector<uint64_t> keys;
  std::vector<loom_commit::ListRecord> records;
  for (uint64_t key = 1; key <= 20; ++key) {
    keys.push_back(key);
    std::vector<loom_commit::ListRecordNode> nodes;
    nodes.push_back(rowNode({number("height", 100)}));
    for (int i = 1; i < 10; ++i) {
      nodes.push_back(rowNode({number("height", 5)}));
    }
    records.push_back(rowRecord(key, std::move(nodes)));
  }
  auto cfg = words();
  cfg[8] = 100;
  process({configOp(cfg), spliceOp(0, 0, keys), recordsOp(std::move(records))});

  std::vector<double> firstTops;
  for (int batch = 0; batch < static_cast<int>(batches_.size()) && firstTops.empty(); batch++) {
    for (const auto& op : hostOps(batch)) {
      if ((op.kind == OpInfo::Kind::Create || op.kind == OpInfo::Kind::Update) && op.tag >= kRowTagFloor &&
          op.props != nullptr && op.props->get_ptr("top") != nullptr && propIsString(op.props, "display", "flex")) {
        firstTops.push_back(op.props->get_ptr("top")->asDouble());
      }
    }
  }
  ASSERT_FALSE(firstTops.empty());
  EXPECT_EQ(std::find_if(firstTops.begin(), firstTops.end(), [](double top) { return top >= 200.0; }), firstTops.end())
      << "a prepare row of 10 nodes does not fit the budget, so only the visible rows are in the first frame";
}

// ---------------------------------------------------------------------------------------------------------------
// Far scrollToOffset uses the same windowed animation, and a splice above a destination being animated follows the
// destination key rather than the index the command named.

TEST_F(LoomListControllerTest, AnimatedFarScrollToOffsetAnimatesToTheRequestedOffset) {
  std::vector<uint64_t> keys;
  std::vector<loom_commit::ListRecord> records;
  for (uint64_t key = 1; key <= 1200; ++key) {
    keys.push_back(key);
    records.push_back(record(key, 50));
  }
  process({configOp(words()), spliceOp(0, 0, keys), recordsOp(std::move(records))});
  clearCaptures();
  process({commandOp(3, 50000, 1 /* animated */, 0)});
  const auto* jump = listUpdateProps("loomOffset");
  ASSERT_NE(jump, nullptr) << "a far animated offset first jumps to the window before it";
  const double preOffset = (*jump)["loomOffset"][0].asDouble();

  clearCaptures();
  publish(preOffset);
  const auto* animate = listUpdateProps("loomAnimateTo");
  ASSERT_NE(animate, nullptr);
  EXPECT_NEAR((*animate)["loomAnimateTo"][0].asDouble(), 50000.0, 1.0)
      << "the requested (reported) offset is the animation target";
  EXPECT_EQ(listUpdateProps("loomOffset"), nullptr) << "no second jump";
}

TEST_F(LoomListControllerTest, AnimatedFarScrollFollowsItsKeyAcrossASpliceAboveIt) {
  std::vector<uint64_t> keys;
  std::vector<loom_commit::ListRecord> records;
  for (uint64_t key = 1; key <= 600; ++key) {
    keys.push_back(key);
    records.push_back(record(key, 50));
  }
  process({configOp(words()), spliceOp(0, 0, keys), recordsOp(std::move(records))});
  clearCaptures();
  process({commandOp(1, 400, /*start*/ 8, 0)}); // destination key 401
  ASSERT_NE(listUpdateProps("loomOffset"), nullptr) << "the pre-jump is sent first";

  // Ten rows arrive above the destination while the animation is pending: the key moves down by 10 rows.
  clearCaptures();
  std::vector<uint64_t> inserted;
  std::vector<loom_commit::ListRecord> insertedRecords;
  for (uint64_t key = 9001; key <= 9010; ++key) {
    inserted.push_back(key);
    insertedRecords.push_back(record(key, 50));
  }
  process({spliceOp(0, 0, inserted), recordsOp(std::move(insertedRecords))});
  const auto* animate = listUpdateProps("loomAnimateTo");
  ASSERT_NE(animate, nullptr) << "the animation lands after the splice, in that step's batch";
  const double target = (*animate)["loomAnimateTo"][0].asDouble();
  EXPECT_GT(target, 20500.0 - kViewport) << "the destination key moved down by the insert";
  EXPECT_LT(target, 20500.0 + kViewport);
  EXPECT_EQ(listUpdateProps("loomOffset"), nullptr) << "no second jump";
}

// An estimate far from the real row size (either way) must settle: the list measures, re-places and stops. On a device
// this was a worker thread at 100% CPU and a main thread applying a batch per frame, forever, with the first window
// never reached (heavy feed rows with estimatedItemSize 300 against ~550 real, or 600 against ~230 real).
TEST_F(LoomListControllerTest, AWrongEstimateSettlesInBoundedSteps) {
  const std::pair<double, double> cases[] = {{230, 600}, {550, 300}, {550, 100}, {230, 64}};
  for (const auto& c : cases) {
    SetUp();
    const double real = c.first;
    const double estimate = c.second;
    std::vector<uint64_t> keys;
    std::vector<loom_commit::ListRecord> records;
    for (uint64_t key = 1; key <= 400; ++key) {
      keys.push_back(key);
      records.push_back(record(key, real + static_cast<double>(key % 7) * 12));
    }
    auto cfg = words();
    cfg[8] = estimate;
    submits_ = 0;
    process({configOp(cfg), spliceOp(0, 0, keys), recordsOp(std::move(records))});
    EXPECT_LT(submits_, 400u) << "real " << real << " estimate " << estimate << ": steps keep queueing themselves";
    EXPECT_LT(batches_.size(), 400u) << "real " << real << " estimate " << estimate << ": a batch per step, forever";
    TearDown();
  }
}

// The same with JS answering the way it does on a device: an initial band of records, then the rows the list asks for
// (`need` events) one answer per round. A wrong estimate changes how many rows the first plan wants, so the list asks
// again; each answer must lead to a settled list, not to another ask for the same rows.
TEST_F(LoomListControllerTest, AWrongEstimateWithAnsweredNeedsSettles) {
  const std::pair<double, double> cases[] = {{230, 600}, {550, 300}, {550, 100}, {230, 64}, {230, 230}};
  for (const auto& c : cases) {
    SetUp();
    const double real = c.first;
    const double estimate = c.second;
    std::vector<uint64_t> keys;
    for (uint64_t key = 1; key <= 1000; ++key) {
      keys.push_back(key);
    }
    std::vector<loom_commit::ListRecord> initial;
    for (uint64_t key = 1; key <= 12; ++key) {
      initial.push_back(record(key, real + static_cast<double>(key % 7) * 12));
    }
    auto cfg = words();
    cfg[8] = estimate;
    submits_ = 0;
    process({configOp(cfg), spliceOp(0, 0, keys), recordsOp(std::move(initial))});
    size_t seen = 0;
    int rounds = 0;
    std::unordered_map<uint64_t, int> asked;
    for (; rounds < 60; ++rounds) {
      std::vector<loom_commit::ListRecord> answers;
      for (; seen < events_.size(); ++seen) {
        if (events_[seen].name != "topLoomListEvent" && events_[seen].payload.getDefault("type", "") != "need") {
          continue;
        }
        const auto* type = events_[seen].payload.get_ptr("type");
        if (type == nullptr || type->asString() != "need") {
          continue;
        }
        for (const auto& key : *events_[seen].payload.get_ptr("keys")) {
          const auto id = static_cast<uint64_t>(key.asDouble());
          ++asked[id];
          answers.push_back(record(id, real + static_cast<double>(id % 7) * 12));
        }
      }
      if (answers.empty()) {
        break;
      }
      process({recordsOp(std::move(answers))});
    }
    int most = 0;
    for (const auto& entry : asked) {
      most = std::max(most, entry.second);
    }
    EXPECT_LT(rounds, 30) << "real " << real << " estimate " << estimate << ": the list keeps asking for rows";
    EXPECT_LE(most, 2) << "real " << real << " estimate " << estimate << ": the same row asked for again and again";
    EXPECT_LT(submits_, 600u) << "real " << real << " estimate " << estimate << ": steps keep queueing themselves";
    TearDown();
  }
}

// A row's layout can change after the list measured it (a rebound instance's text is measured after its first
// layout). The core must follow the row's current size, or the next row stays where the old size put it: a hole
// when the row shrank, an overlap when it grew.
TEST_F(LoomListControllerTest, ARowThatChangesSizeAfterBeingMeasuredMovesTheRowsAfterIt) {
  std::vector<uint64_t> keys;
  std::vector<loom_commit::ListRecord> records;
  for (uint64_t key = 1; key <= 10; ++key) {
    keys.push_back(key);
    records.push_back(record(key, 100));
  }
  process({configOp(words()), spliceOp(0, 0, keys), recordsOp(std::move(records))});

  const auto lastTopOf = [&](Tag tag) {
    double top = -1;
    for (const auto& op : allOps()) {
      if (op.tag == tag && op.props != nullptr && op.props->get_ptr("top") != nullptr) {
        top = op.props->get_ptr("top")->asDouble();
      }
    }
    return top;
  };
  Tag first = 0;
  Tag second = 0;
  for (const Tag row : createdRowTags()) {
    if (lastTopOf(row) == 0) {
      first = row;
    } else if (lastTopOf(row) == 100) {
      second = row;
    }
  }
  ASSERT_NE(first, 0);
  ASSERT_NE(second, 0);

  // The first row grows after it was measured, outside any bind or measure of the list.
  renderer_->cloneNodeWithNewProps(first, folly::dynamic::object("height", 160.0));
  renderer_->completeRoot(kRoot, renderer_->childrenOf(kRoot));
  clearCaptures();
  publish(1);
  EXPECT_DOUBLE_EQ(lastTopOf(second), 160.0) << "the row after a row that changed size must follow its new size";
}

} // namespace
} // namespace facebook::react
