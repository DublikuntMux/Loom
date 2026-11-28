/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#include "LoomListController.h"
#include <unordered_set>

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <limits>

#if LOOM_RENDERER
namespace facebook::react::loom_list {

#ifdef LOOM_TEST_HOOKS
std::atomic<int> ListController::testStopAfterRounds{0};
#endif
namespace {

using loom_commit::Entry;
using loom_commit::Kind;
using loom_commit::ListOp;
using loom_commit::TemplateNode;

constexpr int kMaxRounds = 6;
constexpr float kMeasuredWidthEpsilon = 0.5f;
constexpr uint32_t kMinPoolCap = 8;
constexpr auto kOverlayTimeout = std::chrono::milliseconds(1000);
constexpr auto kViewableInterval = std::chrono::milliseconds(100);

std::atomic<Tag> gNextTag{kListTagBase};

// What a list remembers between mounts, by `listId` (plan 9.2): the average row size, so a second visit starts from a
// good estimate. Per-key sizes are not kept: native keys are interned per mount.
std::mutex gRememberedMutex;
std::unordered_map<uint32_t, float> gRemembered;

folly::dynamic toDynamic(const Entry& entry) {
  switch (entry.kind) {
    case Kind::Number:
      return entry.number;
    case Kind::True:
      return true;
    case Kind::False:
      return false;
    case Kind::String:
      return entry.text != nullptr ? folly::dynamic(*entry.text) : folly::dynamic(nullptr);
    case Kind::Side:
      return entry.side != nullptr ? *entry.side : folly::dynamic(nullptr);
    case Kind::Reset:
    case Kind::StyleRef:
      break;
  }
  return nullptr;
}

void addStyle(folly::dynamic& into, const Entry& entry) {
  if (entry.kind == Kind::StyleRef) {
    if (entry.style != nullptr) {
      for (const auto& inner : entry.style->entries) {
        addStyle(into, inner);
      }
    }
    return;
  }
  if (entry.name == nullptr) {
    return;
  }
  if (entry.kind == Kind::Reset) {
    into.erase(*entry.name);
    return;
  }
  into[*entry.name] = toDynamic(entry);
}

/** The flat props of a node: its prop entries, then its style entries over them (the renderer keeps props merged). */
folly::dynamic entriesToProps(const std::vector<Entry>& props, const std::vector<Entry>& style) {
  folly::dynamic out = folly::dynamic::object();
  for (const auto& entry : props) {
    if (entry.kind != Kind::Reset && entry.name != nullptr) {
      out[*entry.name] = toDynamic(entry);
    }
  }
  for (const auto& entry : style) {
    addStyle(out, entry);
  }
  return out;
}

bool isPlacementKey(const std::string& key) {
  return key == "position" || key == "left" || key == "top" || key == "width" || key == "height" || key == "display" ||
      key == "right" || key == "bottom";
}

/** What changes `from` into `to`: changed values, and null for a key that is gone. Placement keys of a root are kept. */
folly::dynamic diffProps(const folly::dynamic& from, const folly::dynamic& to, bool keepPlacement) {
  folly::dynamic patch = folly::dynamic::object();
  for (const auto& item : to.items()) {
    const auto* before = from.get_ptr(item.first);
    if (before == nullptr || *before != item.second) {
      patch[item.first] = item.second;
    }
  }
  for (const auto& item : from.items()) {
    if (to.get_ptr(item.first) == nullptr && !(keepPlacement && item.first.isString() && isPlacementKey(item.first.asString()))) {
      patch[item.first] = nullptr;
    }
  }
  return patch;
}

}  // namespace

// ---------------------------------------------------------------------------------------------------------------
// Inbox

ListInbox& ListInbox::get() {
  static ListInbox inbox;
  return inbox;
}

std::shared_ptr<HostState> ListInbox::add(Tag tag) {
  std::lock_guard lock(mutex_);
  auto& state = states_[tag];
  if (state == nullptr) {
    state = std::make_shared<HostState>();
  }
  return state;
}

void ListInbox::remove(Tag tag) {
  std::lock_guard lock(mutex_);
  states_.erase(tag);
}

void ListInbox::publish(Tag tag, double offset, double velocity) {
  std::shared_ptr<HostState> state;
  {
    std::lock_guard lock(mutex_);
    const auto found = states_.find(tag);
    if (found == states_.end()) {
      return;
    }
    state = found->second;
  }
  state->offset.store(offset, std::memory_order_relaxed);
  state->velocity.store(velocity, std::memory_order_relaxed);
  state->seq.fetch_add(1, std::memory_order_relaxed);
  if (!state->queued.exchange(true) && state->wake) {
    state->wake();
  }
}

void ListInbox::publishRefresh(Tag tag) {
  std::shared_ptr<HostState> state;
  {
    std::lock_guard lock(mutex_);
    const auto found = states_.find(tag);
    if (found == states_.end()) {
      return;
    }
    state = found->second;
  }
  state->refreshPending.store(1, std::memory_order_release);
  if (!state->queued.exchange(true) && state->wake) {
    state->wake();
  }
}

void ListInbox::publishDrag(Tag tag, int phase, uint64_t key, double center) {
  std::shared_ptr<HostState> state;
  {
    std::lock_guard lock(mutex_);
    const auto found = states_.find(tag);
    if (found == states_.end()) {
      return;
    }
    state = found->second;
  }
  state->dragKey.store(key, std::memory_order_relaxed);
  state->dragCenter.store(center, std::memory_order_relaxed);
  state->dragPhase.store(phase, std::memory_order_release);
  if (!state->queued.exchange(true) && state->wake) {
    state->wake();
  }
}

void ListInbox::publishPress(Tag tag, float x, float y, bool longPress) {
  std::shared_ptr<HostState> state;
  {
    std::lock_guard lock(mutex_);
    const auto found = states_.find(tag);
    if (found == states_.end()) {
      return;
    }
    state = found->second;
  }
  state->pressX.store(x, std::memory_order_relaxed);
  state->pressY.store(y, std::memory_order_relaxed);
  state->pressLong.store(longPress, std::memory_order_relaxed);
  state->pressPending.store(1, std::memory_order_release);
  if (!state->queued.exchange(true) && state->wake) {
    state->wake();
  }
}

void ListInbox::publishBudget(Tag tag, uint32_t microseconds) {
  std::lock_guard lock(mutex_);
  const auto found = states_.find(tag);
  if (found != states_.end()) {
    found->second->budgetUs.store(microseconds, std::memory_order_relaxed);
  }
}

void ListInbox::publishCosts(Tag tag, float create, float patch, float attach) {
  std::lock_guard lock(mutex_);
  const auto found = states_.find(tag);
  if (found != states_.end()) {
    found->second->costCreate.store(create, std::memory_order_relaxed);
    found->second->costPatch.store(patch, std::memory_order_relaxed);
    found->second->costAttach.store(attach, std::memory_order_relaxed);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Controller: setup and ops

ListController::ListController(Tag tag, std::shared_ptr<HostState> host) : tag_(tag), host_(std::move(host)) {}

ListController::~ListController() {
  rememberAverage();
}

void ListController::prewarm(LoomRenderer& renderer) {
  if (!warm_ || bound_.empty() || !nativeRows_) {
    return;
  }
  // A few instances per step, so the first fling rebinds instead of creating (plan 7.5). The target is one prepare
  // zone's worth of each template that is attached now (count + 2), capped by the pool cap.
  uint32_t created = 0;
  constexpr uint32_t kMaxCreatedPerStep = 2;
  std::unordered_map<uint32_t, uint32_t> boundPerTemplate;
  std::unordered_map<uint32_t, std::shared_ptr<const NativeRowData>> sampleFor;
  for (const auto& entry : bound_) {
    const uint32_t templateId = entry.second->templateId;
    boundPerTemplate[templateId] += 1;
    if (sampleFor.count(templateId) == 0 && entry.second->data != nullptr) {
      sampleFor.emplace(templateId, entry.second->data);
    }
  }
  for (const auto& [templateId, count] : boundPerTemplate) {
    const uint32_t target = std::min<uint32_t>(count + 2, std::max<uint32_t>(kMinPoolCap, maxAttachedNative_ + 2));
    auto& free = pool_[templateId];
    const auto sample = sampleFor.find(templateId);
    if (sample == sampleFor.end()) {
      continue;
    }
    while (created < kMaxCreatedPerStep && free.size() + count < target) {
      free.push_back(createInstance(renderer, sample->second));
      ++created;
    }
    if (created >= kMaxCreatedPerStep) {
      break;
    }
  }
}

void ListController::rememberAverage() {
  if (listId_ == 0) {
    return;
  }
  const float measured = core_.measuredAverage();
  if (measured <= 0) {
    return;
  }
  std::lock_guard lock(gRememberedMutex);
  gRemembered[listId_] = std::max(1.0f, measured);
}

Config ListController::makeConfig(const std::vector<double>& w) const {
  const auto word = [&](size_t i, double fallback) { return i < w.size() ? w[i] : fallback; };
  Config cfg;
  const int kind = static_cast<int>(word(0, 0));
  cfg.kind = kind == 1 ? LayoutKind::Grid : kind == 2 ? LayoutKind::Masonry : LayoutKind::List;
  cfg.columns = std::max(1, static_cast<int>(word(1, 1)));
  cfg.columnGap = static_cast<float>(word(2, 0));
  cfg.gap = static_cast<float>(word(3, 0));
  cfg.padStart = static_cast<float>(word(4, 0));
  cfg.padEnd = static_cast<float>(word(5, 0));
  cfg.padCrossStart = static_cast<float>(word(6, 0));
  cfg.padCrossEnd = static_cast<float>(word(7, 0));
  cfg.estimated = static_cast<float>(word(8, 64));
  cfg.alignAtEnd = word(9, 0) != 0;
  cfg.keepEdgesWarm = word(10, 1) != 0;
  cfg.startThreshold = static_cast<float>(word(11, 1));
  cfg.endThreshold = static_cast<float>(word(12, 1));
  cfg.maintainThreshold = static_cast<float>(word(20, -1));
  return cfg;
}

void ListController::configure(const std::vector<double>& words) {
  config_ = makeConfig(words);
  horizontal_ = words.size() > 13 && words[13] != 0;
  recycle_ = words.size() > 14 && words[14] != 0;
  nativeRows_ = words.size() <= 15 || words[15] != 0;
  reorderable_ = words.size() > 16 && words[16] != 0;
  listId_ = words.size() > 19 ? static_cast<uint32_t>(words[19]) : 0;
  hold_ = words.size() > 21 && words[21] != 0;
  testHooks_ = words.size() > 22 && words[22] != 0;
  if (listId_ != 0 && !configured_) {
    std::lock_guard lock(gRememberedMutex);
    const auto found = gRemembered.find(listId_);
    if (found != gRemembered.end()) {
      config_.estimated = found->second;
    }
  }
  configured_ = true;
  core_.setConfig(config_);
  dirty_ = true;
}

void ListController::splice(const ListOp& op) {
  Splice splice;
  splice.start = op.start;
  splice.deleteCount = op.deleteCount;
  splice.inserted.reserve(op.rows.size());
  for (const auto& row : op.rows) {
    splice.inserted.push_back(RowInfo{row.key, row.type, row.flags});
  }
  // Rows leaving the store take their instances with them.
  const uint32_t oldCount = core_.size();
  const uint32_t start = std::min(op.start, oldCount);
  const uint32_t del = std::min(op.deleteCount, oldCount - start);
  std::vector<Key> removed;
  removed.reserve(del);
  for (uint32_t i = start; i < start + del; ++i) {
    removed.push_back(core_.keyAt(i));
  }
  // A splice that replaces every row is a new data set: the anchor resets to the start (or the end for a chat) when
  // its key is gone, instead of staying at whatever index the old anchor happened to land on (plan 13).
  if (oldCount > 0 && start == 0 && del == oldCount && !splice.inserted.empty()) {
    core_.replaceAll(splice.inserted);
  } else {
    core_.splice(splice);
  }
  for (const Key key : removed) {
    if (core_.indexOf(key) < 0) {
      attachedKeys_.erase(key);
      reactKeys_.erase(key);
      reactCells_.erase(key);
      needRecords_.erase(key);
      requestedRecords_.erase(key);
      rebindKeys_.erase(key);
    }
  }
  if (animated_.active && pendingOffset_.set && !animated_.hasFinal && animated_.key != kNoKey) {
    // A splice above the destination moved its index: the pending host animation must follow the key (plan 9.1).
    const int64_t index = core_.indexOf(animated_.key);
    double target = 0;
    if (index >= 0) {
      core_.ensurePlacedThrough(static_cast<uint32_t>(index));
      if (core_.offsetOfIndex(
              static_cast<uint32_t>(index), animated_.align, animated_.offset, lastViewport_, target)) {
        pendingOffset_.offset = target;
        animated_.index = static_cast<uint32_t>(index);
      }
    }
  }
  dirty_ = true;
}

void ListController::records(ListOp& op) {
  for (auto& record : op.records) {
    Record* rec = core_.mutableRecord(record.key);
    if (rec == nullptr) {
      continue;
    }
    if (record.templateId == 0 || record.tmpl == nullptr) {
      reactKeys_.insert(record.key);
      rec->payload.reset();
    } else {
      auto data = std::make_shared<NativeRowData>();
      data->tmpl = record.tmpl;
      data->templateId = record.templateId;
      data->nodes = std::move(record.nodes);
      const bool replaced = rec->payload != nullptr;
      rec->payload = std::move(data);
      reactKeys_.erase(record.key);
      if (replaced) {
        core_.invalidateSize(record.key);
        rebindKeys_.insert(record.key);
      }
      // A record can arrive after the core attached its row (a jump outside the projected band, the rest of the
      // band filling in). Without an instance that row would stay blank and hold a staged jump forever.
      if (bound_.count(record.key) == 0 && attachedKeys_.count(record.key) != 0) {
        attachPending_.insert(record.key);
      }
    }
    requestedRecords_.erase(record.key);
    needRecords_.erase(record.key);
  }
  dirty_ = true;
}

void ListController::command(const std::vector<double>& w) {
  if (w.size() < 4) {
    return;
  }
  const int cmd = static_cast<int>(w[0]);
  const uint32_t n = core_.size();
  switch (cmd) {
    case 1: {  // scrollToIndex(index, align | animated << 3, offset)
      const auto alignWord = static_cast<int>(w[2]);
      const auto align = static_cast<Align>(alignWord & 7);
      const auto index = static_cast<uint32_t>(std::max(0.0, w[1]));
      if ((alignWord & 8) != 0) {
        beginAnimatedScroll(index, align, static_cast<float>(w[3]), false, 0);
      } else {
        core_.jumpToIndex(index, align, static_cast<float>(w[3]));
      }
      break;
    }
    case 2: {  // scrollToKey(key, align | animated << 3, offset)
      const auto alignWord = static_cast<int>(w[2]);
      const auto align = static_cast<Align>(alignWord & 7);
      const auto found = core_.indexOf(static_cast<Key>(w[1]));
      if (found < 0) {
        break;
      }
      if ((alignWord & 8) != 0) {
        beginAnimatedScroll(static_cast<uint32_t>(found), align, static_cast<float>(w[3]), false, 0);
      } else {
        core_.jumpToIndex(static_cast<uint32_t>(found), align, static_cast<float>(w[3]));
      }
      break;
    }
    case 3: {  // scrollToOffset(reported, animated)
      const bool animated = w[2] != 0;
      const double native = core_.nativeOffsetFor(w[1]);
      const double distance = std::fabs(native - lastScroll_);
      if (distance < 2.0 * lastViewport_ || n == 0) {
        pendingOffset_ = {true, native, animated};
        animated_ = {};
      } else {
        const double fraction = std::clamp(w[1] / std::max(1.0, static_cast<double>(core_.contentSize())), 0.0, 1.0);
        const auto index = static_cast<uint32_t>(fraction * (n - 1));
        if (animated) {
          beginAnimatedScroll(index, Align::Start, 0, true, native);
        } else {
          core_.jumpToIndex(index, Align::Start, 0);
        }
      }
      break;
    }
    case 4:  // scrollToEnd(animated)
      if (n > 0) {
        if (w[1] != 0) {
          beginAnimatedScroll(n - 1, Align::End, 0, false, 0);
        } else {
          core_.jumpToIndex(n - 1, Align::End, 0);
        }
      }
      break;
    case 5:  // scrollToStart(animated)
      if (n > 0) {
        if (w[1] != 0) {
          beginAnimatedScroll(0, Align::Start, 0, false, 0);
        } else {
          core_.jumpToIndex(0, Align::Start, 0);
        }
      }
      break;
    case 6:  // the app confirmed (1) or rejected (0) a reorder
      if (w[1] == 0) {
        core_.cancelOverlay();
      }
      overlayWaiting_ = false;
      break;
    default:  // 7: touch, a React-row window change that needs a step
      break;
  }
  dirty_ = true;
}

void ListController::beginAnimatedScroll(uint32_t index, Align align, float offset, bool hasFinal, double final) {
  const uint32_t n = core_.size();
  if (n == 0) {
    return;
  }
  index = std::min(index, n - 1);
  animated_ = {};
  const auto anchor = core_.anchor();
  const double viewport = lastViewport_ > 0 ? lastViewport_ : 320.0;
  const double rowsPerViewport = std::max(1.0, viewport / std::max(1.0f, core_.averageAdvance()));
  const double distance = std::fabs(static_cast<double>(index) - static_cast<double>(anchor.index));
  if (distance <= 2.0 * rowsPerViewport) {
    // Close: one host animation to the exact offset. The rows it crosses are placed and measured in this step.
    core_.ensurePlacedThrough(index);
    double target = final;
    if (hasFinal || core_.offsetOfIndex(index, align, offset, static_cast<float>(viewport), target)) {
      pendingOffset_ = {true, target, true};
      return;
    }
    core_.jumpToIndex(index, align, offset);
    return;
  }
  // Far: jump (staged) to one viewport before the target; the destination is prepared, then the host animates the
  // last viewport so the animation never meets an unready row and JS never runs per frame.
  const auto rows = static_cast<uint32_t>(rowsPerViewport);
  uint32_t pre = index;
  if (index >= anchor.index) {
    pre = index > rows ? index - rows : 0;
  } else {
    pre = std::min<uint32_t>(n - 1, index + rows);
  }
  if (pre == index) {
    core_.jumpToIndex(index, align, offset);
    return;
  }
  animated_.active = true;
  animated_.index = index;
  animated_.key = core_.keyAt(index);
  animated_.align = align;
  animated_.offset = offset;
  animated_.hasFinal = hasFinal;
  animated_.final = final;
  core_.jumpToIndex(pre, Align::Start, 0);
}

bool ListController::tryFinishAnimatedScroll() {
  if (!animated_.active || !animated_.preJumped) {
    return false;
  }
  // Follow the destination key: a splice above it moved its index since the command.
  uint32_t index = animated_.index;
  if (animated_.key != kNoKey) {
    const int64_t current = core_.indexOf(animated_.key);
    if (current >= 0) {
      index = static_cast<uint32_t>(current);
    } else if (!animated_.hasFinal) {
      animated_ = {}; // the destination key is gone; the pre-jump stays where it is
      return false;
    }
  }
  double target = animated_.final;
  bool have = animated_.hasFinal;
  if (!have) {
    have = core_.offsetOfIndex(index, animated_.align, animated_.offset, lastViewport_, target);
  }
  if (!have) {
    core_.ensurePlacedThrough(index);
    have = core_.offsetOfIndex(index, animated_.align, animated_.offset, lastViewport_, target);
  }
  if (!have) {
    return false;
  }
  if (core_.anyPendingInRange(target, target + lastViewport_)) {
    return false; // the destination still has rows without sizes; the next round prepares them
  }
  pendingOffset_ = {true, target, true};
  // `animated_` stays until publishHostProps sends the command: a splice before then re-resolves the destination.
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// Rows

folly::dynamic ListController::placementProps(const Placement& p, bool visible) const {
  folly::dynamic out = folly::dynamic::object("position", "absolute")("display", visible ? "flex" : "none");
  if (horizontal_) {
    out["left"] = p.start;
    out["top"] = p.cross;
    out["height"] = p.width;
  } else {
    out["left"] = p.cross;
    out["top"] = p.start;
    out["width"] = p.width;
  }
  return out;
}

void ListController::applyPlacement(LoomRenderer& renderer, Tag tag, folly::dynamic& last, const Placement& placement) {
  const auto next = placementProps(placement, true);
  if (!last.isObject()) {
    renderer.cloneNodeWithNewProps(tag, next);
  } else {
    const auto patch = diffProps(last, next, false);
    if (!patch.empty()) {
      renderer.cloneNodeWithNewProps(tag, patch);
    }
  }
  last = next;
}

std::unique_ptr<ListController::Instance> ListController::createInstance(
    LoomRenderer& renderer,
    const std::shared_ptr<const NativeRowData>& data) {
  auto instance = std::make_unique<Instance>();
  const auto& nodes = data->tmpl->nodes;
  instance->templateId = data->templateId;
  instance->data = data;
  instance->base = gNextTag.fetch_add(static_cast<Tag>(2 * nodes.size()));
  instance->props.resize(nodes.size());
  instance->text.resize(nodes.size());
  for (size_t i = 0; i < nodes.size(); ++i) {
    const auto& tnode = nodes[i];
    const auto& record = data->nodes[i];
    const Tag tag = instance->base + 2 * static_cast<Tag>(i);
    if (tnode.kind == TemplateNode::Skip) {
      continue;
    }
    const Tag parent = i == 0 ? tag_ : instance->base + 2 * static_cast<Tag>(tnode.parentIndex);
    if (tnode.kind == TemplateNode::RawText) {
      renderer.createRawTextNode(tag, record.text);
      instance->text[i] = record.text;
      renderer.insertChildTag(parent, tag, 0);
      continue;
    }
    auto props = entriesToProps(record.props, record.style);
    instance->props[i] = props;
    if (i == 0) {
      // Created hidden: the first placement shows it, in the same batch as its position. The list host owns this
      // view's position (it scrolls and clips it), so it must never flatten to a layout-only node.
      props["position"] = "absolute";
      props["display"] = "none";
      props["collapsable"] = false;
    }
    renderer.createNode(tag, record.typeName != nullptr ? *record.typeName : std::string("RCTView"), props, nullptr);
    if ((tnode.flags & loom_commit::TemplateInline) != 0) {
      renderer.createRawTextNode(tag + 2, record.text);
      instance->text[i] = record.text;
      renderer.insertChildTag(tag, tag + 2, 0);
    }
    renderer.insertChildTag(parent, tag, 0);
  }
  return instance;
}

/**
 * What binding a row costs the UI thread. The host measures its costs per view op, and a row is one op per node of its
 * template (a fresh instance creates every node, a pooled one patches them), so a feed row of 25 nodes costs 25 ops.
 * Before the first frame is released that is what is charged; afterwards a row is charged as one op.
 */
uint32_t ListController::bindCost(Key key) const {
  const Record* rec = core_.record(key);
  const auto data = rec != nullptr ? std::static_pointer_cast<const NativeRowData>(rec->payload) : nullptr;
  const uint32_t patch = static_cast<uint32_t>(host_->costPatch.load(std::memory_order_relaxed));
  const uint32_t attach = static_cast<uint32_t>(host_->costAttach.load(std::memory_order_relaxed));
  if (data == nullptr || !nativeRows_) {
    return patch + attach;
  }
  uint32_t perNode = patch + attach;
  if (bound_.count(key) == 0) {
    const auto free = pool_.find(data->templateId);
    if (free == pool_.end() || free->second.empty()) {
      perNode += static_cast<uint32_t>(host_->costCreate.load(std::memory_order_relaxed));
    }
  }
  // Per node only until the first frame is released: that frame must hold just the visible rows. While scrolling, a
  // prepare row is cheap to defer wrongly (the viewport reaches it first), so it keeps the one-op-per-row charge.
  return released_ ? perNode : static_cast<uint32_t>(std::max<size_t>(1, data->tmpl->nodes.size())) * perNode;
}

void ListController::rebind(LoomRenderer& renderer, Instance& instance, const std::shared_ptr<const NativeRowData>& data) {
  ++instance.contentVersion;
  const auto& nodes = instance.data->tmpl->nodes;
  for (size_t i = 0; i < nodes.size() && i < data->nodes.size(); ++i) {
    const auto& tnode = nodes[i];
    const auto& record = data->nodes[i];
    const Tag tag = instance.base + 2 * static_cast<Tag>(i);
    if (tnode.kind == TemplateNode::Skip) {
      continue;
    }
    if (tnode.kind == TemplateNode::RawText) {
      if (instance.text[i] != record.text) {
        renderer.updateRawText(tag, record.text);
        instance.text[i] = record.text;
      }
      continue;
    }
    auto props = entriesToProps(record.props, record.style);
    const auto patch = diffProps(instance.props[i], props, i == 0);
    if (!patch.empty()) {
      renderer.cloneNodeWithNewProps(tag, patch);
    }
    instance.props[i] = std::move(props);
    if ((tnode.flags & loom_commit::TemplateInline) != 0 && instance.text[i] != record.text) {
      renderer.updateRawText(tag + 2, record.text);
      instance.text[i] = record.text;
    }
  }
  instance.data = data;
}

ListController::Instance* ListController::bindNative(
    LoomRenderer& renderer,
    const Placement& placement,
    const std::shared_ptr<const NativeRowData>& data) {
  Instance* instance = nullptr;
  const auto found = bound_.find(placement.key);
  if (found != bound_.end()) {
    instance = found->second.get();
    if (instance->templateId != data->templateId) {
      release(renderer, placement.key);
      instance = nullptr;
    } else if (instance->data != data) {
      rebind(renderer, *instance, data);
    }
  }
  if (instance == nullptr) {
    auto& free = pool_[data->templateId];
    std::unique_ptr<Instance> taken;
    if (!free.empty()) {
      taken = std::move(free.back());
      free.pop_back();
      rebind(renderer, *taken, data);
    } else {
      taken = createInstance(renderer, data);
    }
    taken->key = placement.key;
    instance = taken.get();
    bound_[placement.key] = std::move(taken);
    maxAttachedNative_ = std::max<uint32_t>(maxAttachedNative_, static_cast<uint32_t>(bound_.size()));
  }
  // One props patch brings the row to its place, shown: content (above) and position change in the same batch.
  applyPlacement(renderer, instance->base, instance->placement, placement);
  instance->visible = true;
  return instance;
}

void ListController::release(LoomRenderer& renderer, Key key) {
  const auto found = bound_.find(key);
  if (found == bound_.end()) {
    return;
  }
  auto instance = std::move(found->second);
  bound_.erase(found);
  instance->visible = false;
  instance->key = kNoKey;
  // Not rebound while visible: it is hidden first, and rebinds when it takes another row (plan 9.1).
  renderer.cloneNodeWithNewProps(instance->base, folly::dynamic::object("display", "none"));
  instance->placement = folly::dynamic();
  pool_[instance->templateId].push_back(std::move(instance));
}

void ListController::trimPools(LoomRenderer& renderer) {
  const uint32_t cap = std::max<uint32_t>(kMinPoolCap, maxAttachedNative_ + 2);
  for (auto& entry : pool_) {
    auto& free = entry.second;
    while (free.size() > cap) {
      renderer.removeChildTag(tag_, free.back()->base);
      free.pop_back();
    }
  }
}

Tag ListController::rootTagOf(Key key) const {
  const auto native = bound_.find(key);
  if (native != bound_.end()) {
    return native->second->base;
  }
  const auto cell = reactCells_.find(key);
  return cell != reactCells_.end() ? cell->second : 0;
}

bool ListController::isMeasured(Key key, float width) const {
  const Record* rec = core_.record(key);
  return rec != nullptr && rec->measured && std::fabs(rec->sizeWidth - width) < kMeasuredWidthEpsilon;
}

// ---------------------------------------------------------------------------------------------------------------
// One step

void ListController::syncCells(LoomRenderer& renderer) {
  const auto children = renderer.childrenOf(tag_);
  std::unordered_map<Tag, Key> seen;
  seen.reserve(children.size());
  reactCells_.clear();
  static const std::string kPrefix = "loomcell:";
  for (const Tag child : children) {
    if (child >= kListTagBase) {
      continue;
    }
    // The key a cell holds is its nativeID, read every time: a recycled cell keeps its tag and gets a new nativeID when
    // it is assigned to another item (plan 7.3), so a key remembered per tag would point at the old row forever.
    Key key = kNoKey;
    const auto id = renderer.nativeIdOf(child);
    if (id.compare(0, kPrefix.size(), kPrefix) == 0) {
      key = static_cast<Key>(std::strtoull(id.c_str() + kPrefix.size(), nullptr, 10));
    }
    const auto known = cellKeyOfTag_.find(child);
    if (known != cellKeyOfTag_.end() && known->second != key) {
      // Reassigned: the placement last applied belonged to the old item. Forget it so the new item is placed (and
      // measured) from the core's placement for its own key.
      cellPlacement_.erase(child);
    }
    seen.emplace(child, key);
    if (key != kNoKey) {
      reactCells_[key] = child;
    }
  }
  for (auto it = cellPlacement_.begin(); it != cellPlacement_.end();) {
    it = seen.count(it->first) != 0 ? std::next(it) : cellPlacement_.erase(it);
  }
  cellKeyOfTag_ = std::move(seen);
  // A cell can mount after the core attached its key (the window event is one commit behind the attach). Place it
  // at the core's placement and measure it; until then the row would be blank at its estimate.
  for (const auto& entry : reactCells_) {
    if (cellPlacement_.count(entry.second) == 0 && attachedKeys_.count(entry.first) != 0) {
      attachPending_.insert(entry.first);
    }
  }
}

bool ListController::prepare(LoomRenderer& renderer, const Frame& frame) {
  bool layoutNeeded = false;
  const auto ensure = [&](const Placement& p) {
    attachedKeys_.insert(p.key);
    Record* rec = core_.mutableRecord(p.key);
    if (rec == nullptr) {
      return;
    }
    const auto data = std::static_pointer_cast<const NativeRowData>(rec->payload);
    if (data != nullptr && nativeRows_) {
      bindNative(renderer, p, data);
      if (!isMeasured(p.key, p.width)) {
        measuring_.push_back(p.key);
        measuringPlacement_[p.key] = p;
        layoutNeeded = true;
      }
    } else if (reactKeys_.count(p.key) != 0 || !nativeRows_) {
      reactKeys_.insert(p.key);
      const auto cell = reactCells_.find(p.key);
      if (cell != reactCells_.end()) {
        auto& last = cellPlacement_[cell->second];
        applyPlacement(renderer, cell->second, last, p);
        if (!isMeasured(p.key, p.width)) {
          measuring_.push_back(p.key);
          measuringPlacement_[p.key] = p;
          layoutNeeded = true;
        }
      }
    } else if (requestedRecords_.count(p.key) == 0) {
      needRecords_.insert(p.key);
    }
  };

  // The per-frame apply budget (plan 8.1): the rows the viewport needs always go in; the prepare zone fills the rest,
  // nearest first. A row over budget is left for a later step (attached, not bound), so no frame blocks on a jump.
  const uint32_t budget = host_->budgetUs.load(std::memory_order_relaxed);
  const auto budgetCost = [&](Key key, float) -> uint32_t { return bindCost(key); };
  std::vector<const Placement*> order;
  order.reserve(frame.attach.size() + frame.move.size());
  const double center = lastScroll_ + lastViewport_ * 0.5;
  for (const auto& p : frame.attach) {
    order.push_back(&p);
  }
  for (const auto& p : frame.move) {
    order.push_back(&p);
  }
  std::stable_sort(order.begin(), order.end(), [&](const Placement* a, const Placement* b) {
    const bool aVisible = a->start + a->size > lastScroll_ && a->start < lastScroll_ + lastViewport_;
    const bool bVisible = b->start + b->size > lastScroll_ && b->start < lastScroll_ + lastViewport_;
    if (aVisible != bVisible) {
      return aVisible;
    }
    return std::fabs(a->start + a->size * 0.5f - center) < std::fabs(b->start + b->size * 0.5f - center);
  });
  uint32_t spent = 0;
  for (const Placement* p : order) {
    const bool visible = p->start + p->size > lastScroll_ && p->start < lastScroll_ + lastViewport_;
    const uint32_t cost = budgetCost(p->key, p->width);
    if (!visible && budget > 0 && spent + cost > budget) {
      attachPending_.insert(p->key);
      // A React row has no instance to defer: its cell is mounted by JS, which only learns of the key through the
      // window. Keep it in the window now, or the row never gets a cell and the step loop never settles.
      const Record* deferred = core_.record(p->key);
      const bool nativeRow = deferred != nullptr && deferred->payload != nullptr && nativeRows_;
      if (!nativeRow && (reactKeys_.count(p->key) != 0 || !nativeRows_ || (deferred != nullptr && deferred->payload == nullptr))) {
        attachedKeys_.insert(p->key);
        reactKeys_.insert(p->key);
      }
      continue;
    }
    spent += cost;
    ensure(*p);
  }
  return layoutNeeded;
}

bool ListController::placePending(LoomRenderer& renderer) {
  bool placed = false;
  const uint32_t budget = host_->budgetUs.load(std::memory_order_relaxed);
  uint32_t spent = 0;
  // Visible rows first, then nearest to the viewport centre: the same budget as prepare.
  std::vector<std::pair<const Placement*, Key>> order;
  for (auto it = attachPending_.begin(); it != attachPending_.end();) {
    const Placement* placement = core_.attachedPlacement(*it);
    if (placement == nullptr) {
      // The row left the window while it waited (a shrinking estimate moves the edge): nothing to place any more, and
      // keeping it would wake the controller forever.
      it = attachPending_.erase(it);
      continue;
    }
    order.emplace_back(placement, *it);
    ++it;
  }
  const double center = lastScroll_ + lastViewport_ * 0.5;
  std::stable_sort(order.begin(), order.end(), [&](const auto& a, const auto& b) {
    const bool aVisible = a.first->start + a.first->size > lastScroll_ && a.first->start < lastScroll_ + lastViewport_;
    const bool bVisible = b.first->start + b.first->size > lastScroll_ && b.first->start < lastScroll_ + lastViewport_;
    if (aVisible != bVisible) {
      return aVisible;
    }
    return std::fabs(a.first->start + a.first->size * 0.5f - center) < std::fabs(b.first->start + b.first->size * 0.5f - center);
  });
  for (const auto& [placement, key] : order) {
    if (attachPending_.count(key) == 0) {
      continue;
    }
    const bool visible = placement->start + placement->size > lastScroll_ && placement->start < lastScroll_ + lastViewport_;
    const uint32_t cost = bindCost(key);
    if (!visible && budget > 0 && spent + cost > budget) {
      continue; // a later step
    }
    spent += cost;
    auto it = attachPending_.find(key);
    if (it == attachPending_.end()) {
      continue;
    }
    it = attachPending_.erase(it);
    const Record* rec = core_.record(key);
    const auto data = rec != nullptr ? std::static_pointer_cast<const NativeRowData>(rec->payload) : nullptr;
    if (data != nullptr && nativeRows_) {
      bindNative(renderer, *placement, data);
    } else {
      const auto cell = reactCells_.find(key);
      if (cell == reactCells_.end()) {
        continue;
      }
      applyPlacement(renderer, cell->second, cellPlacement_[cell->second], *placement);
    }
    if (!isMeasured(key, placement->width) && measuringPlacement_.count(key) == 0) {
      measuring_.push_back(key);
      measuringPlacement_[key] = *placement;
    }
    placed = true;
  }
  if (!placed && !order.empty()) {
    // A budget smaller than one row would otherwise never make progress: bind the nearest row anyway; the budget is a
    // target, and the next step continues.
    const auto& [placement, key] = order.front();
    const Record* rec = core_.record(key);
    const auto data = rec != nullptr ? std::static_pointer_cast<const NativeRowData>(rec->payload) : nullptr;
    const auto cell = reactCells_.find(key);
    if (data != nullptr && nativeRows_) {
      attachPending_.erase(key);
      bindNative(renderer, *placement, data);
      placed = true;
    } else if (cell != reactCells_.end()) {
      attachPending_.erase(key);
      applyPlacement(renderer, cell->second, cellPlacement_[cell->second], *placement);
      placed = true;
    }
    if (placed && !isMeasured(key, placement->width) && measuringPlacement_.count(key) == 0) {
      measuring_.push_back(key);
      measuringPlacement_[key] = *placement;
    }
  }
  return placed;
}

void ListController::measure(LoomRenderer& renderer) {
  std::vector<Key> keys;
  keys.swap(measuring_);
  for (const Key key : keys) {
    const Tag tag = rootTagOf(key);
    float w = 0;
    float h = 0;
    if (tag == 0 || !renderer.layoutSizeOf(tag, w, h)) {
      continue;
    }
    const float main = horizontal_ ? w : h;
    const float cross = horizontal_ ? h : w;
    core_.setRowSize(key, main, cross);
  }
  measuringPlacement_.clear();
}

bool ListController::reconcileSizes(LoomRenderer& renderer) {
  bool changed = false;
  for (const auto& entry : bound_) {
    const Record* rec = core_.record(entry.first);
    float w = 0;
    float h = 0;
    if (rec == nullptr || !rec->measured || !renderer.layoutSizeOf(entry.second->base, w, h)) {
      continue;
    }
    const float main = horizontal_ ? w : h;
    const float cross = horizontal_ ? h : w;
    if (std::fabs(rec->size - main) > 0.5f) {
      core_.setRowSize(entry.first, main, cross);
      changed = true;
    }
  }
  return changed;
}

void ListController::commitTree(LoomRenderer& renderer) {
  const Tag root = renderer.rootTag();
  if (root != 0) {
    renderer.completeRoot(root, renderer.childrenOf(root));
  }
}

void ListController::publishHostProps(LoomRenderer& renderer, const Frame& frame) {
  folly::dynamic patch = folly::dynamic::object();
  if (frame.contentSize != lastContentSize_) {
    lastContentSize_ = frame.contentSize;
    patch["loomContentSize"] = frame.contentSize;
  }
  if (!mapSent_ || !(frame.map == lastMap_)) {
    mapSent_ = true;
    lastMap_ = frame.map;
    patch["loomMap"] = folly::dynamic::array(frame.map.x0, frame.map.bias);
  }
  // `[value, seq]`: the sequence makes a repeated value a new prop, so a second jump to the same offset still applies.
  if (frame.hasOffset()) {
    patch["loomOffset"] = folly::dynamic::array(frame.setOffset, ++offsetSeq_);
  } else if (pendingOffset_.set) {
    patch[pendingOffset_.animated ? "loomAnimateTo" : "loomOffset"] = folly::dynamic::array(pendingOffset_.offset, ++offsetSeq_);
    pendingOffset_.set = false;
    animated_ = {};
  } else if (frame.shift != 0) {
    patch["loomShift"] = folly::dynamic::array(frame.shift, ++offsetSeq_);
  }
  std::vector<double> sticky;
  if (frame.sticky.present) {
    const Tag root = rootTagOf(frame.sticky.key);
    const double next = std::isinf(frame.sticky.nextStart) ? -1.0 : frame.sticky.nextStart;
    sticky = {1.0, static_cast<double>(root), frame.sticky.flowStart, frame.sticky.size, next};
  } else {
    sticky = {0.0};
  }
  if (sticky != lastSticky_) {
    lastSticky_ = sticky;
    folly::dynamic array = folly::dynamic::array();
    for (const double v : sticky) {
      array.push_back(v);
    }
    patch["loomSticky"] = std::move(array);
  }
  if (!released_ && !frame.staged) {
    released_ = true;
    patch["loomHold"] = false;
  }
  if (testHooks_) {
    // Bench-only: the core's placement and content version per bound row, so the host can verify at draw time that
    // nothing visible is drawn at a stale position or with content that changed while it was on screen.
    folly::dynamic rows = folly::dynamic::array();
    for (const auto& entry : bound_) {
      const Placement* placement = core_.attachedPlacement(entry.first);
      if (placement == nullptr) {
        continue;
      }
      rows.push_back(folly::dynamic::array(
          static_cast<double>(entry.second->base),
          static_cast<double>(entry.first),
          placement->start,
          placement->size,
          static_cast<double>(entry.second->contentVersion)));
    }
    patch["loomRows"] = std::move(rows);
    patch["loomBlank"] = core_.visiblePendingPx(lastScroll_, lastViewport_);
  }
  if (!patch.empty()) {
    renderer.cloneNodeWithNewProps(tag_, patch);
  }
}

Key ListController::keyOfRowTag(Tag rowTag) const {
  for (const auto& entry : bound_) {
    if (entry.second->base == rowTag) {
      return entry.first;
    }
  }
  for (const auto& entry : reactCells_) {
    if (entry.second == rowTag) {
      return entry.first;
    }
  }
  return kNoKey;
}

// A tap on a native row: the host only knows the point. The node under it, or the nearest ancestor inside the row that
// has a press handler, is the target; JS re-projects that one item and calls its handler (plan 7.2 item 3).
void ListController::handlePress(LoomRenderer& renderer) {
  if (host_->pressPending.exchange(0, std::memory_order_acquire) == 0) {
    return;
  }
  const float x = host_->pressX.load(std::memory_order_relaxed);
  const float y = host_->pressY.load(std::memory_order_relaxed);
  const bool longPress = host_->pressLong.load(std::memory_order_relaxed);
  const char* handler = longPress ? "onLongPress" : "onPress";
  for (const auto& entry : bound_) {
    const Instance& instance = *entry.second;
    if (!instance.visible || !instance.placement.isObject()) {
      continue;
    }
    const auto* left = instance.placement.get_ptr("left");
    const auto* top = instance.placement.get_ptr("top");
    float width = 0;
    float height = 0;
    if (left == nullptr || top == nullptr || !renderer.layoutSizeOf(instance.base, width, height)) {
      continue;
    }
    const float localX = x - static_cast<float>(left->asDouble());
    const float localY = y - static_cast<float>(top->asDouble());
    if (localX < 0 || localY < 0 || localX > width || localY > height) {
      continue;
    }
    Tag hit = renderer.findNodeAtPoint(instance.base, localX, localY);
    if (hit == 0) {
      hit = instance.base;
    }
    for (Tag node = hit; node >= instance.base; node = renderer.parentOf(node)) {
      if (renderer.boolPropOf(node, handler)) {
        renderer.emitEvent(
            tag_,
            "topLoomListEvent",
            folly::dynamic::object("type", "press")("key", static_cast<double>(entry.first))(
                "node", static_cast<double>((node - instance.base) / 2))("kind", longPress ? "longPress" : "press"));
        return;
      }
      if (node == instance.base) {
        break;
      }
    }
    return;
  }
}

void ListController::handleRefresh(LoomRenderer& renderer) {
  if (host_->refreshPending.exchange(0, std::memory_order_acquire) == 0) {
    return;
  }
  renderer.emitEvent(tag_, "topLoomListEvent", folly::dynamic::object("type", "refresh"));
}

void ListController::handleDrag(LoomRenderer& renderer) {
  const int phase = host_->dragPhase.exchange(0, std::memory_order_acquire);
  const auto now = std::chrono::steady_clock::now();
  if (phase == 1) {
    core_.beginDrag(keyOfRowTag(static_cast<Tag>(host_->dragKey.load(std::memory_order_relaxed))));
  } else if (phase == 2) {
    core_.dragTo(host_->dragCenter.load(std::memory_order_relaxed));
  } else if (phase == 3) {
    const auto state = core_.endDrag();
    if (state.active) {
      overlayWaiting_ = true;
      overlayDeadline_ = now + kOverlayTimeout;
      renderer.emitEvent(
          tag_,
          "topLoomListEvent",
          folly::dynamic::object("type", "reorder")("key", static_cast<double>(state.key))("from", state.fromIndex)("to", state.toIndex));
    }
  } else if (phase == 4) {
    core_.endDrag();
    core_.cancelOverlay();
  }
  if (overlayWaiting_ && core_.overlayActive() && now > overlayDeadline_) {
    // The app never confirmed the move: rows go back to the store order (plan 18.5).
    overlayWaiting_ = false;
    core_.cancelOverlay();
  } else if (!core_.overlayActive()) {
    overlayWaiting_ = false;
  }
}

void ListController::emitEvents(LoomRenderer& renderer, const Frame& frame, double scroll) {
  const auto now = std::chrono::steady_clock::now();
  const auto emit = [&](folly::dynamic payload) { renderer.emitEvent(tag_, "topLoomListEvent", std::move(payload)); };

  if (!needRecords_.empty()) {
    folly::dynamic keys = folly::dynamic::array();
    for (const Key key : needRecords_) {
      keys.push_back(static_cast<double>(key));
      requestedRecords_.insert(key);
    }
    needRecords_.clear();
    emit(folly::dynamic::object("type", "need")("keys", std::move(keys)));
  }

  // React rows: the keys native wants mounted (plan 7.4). Sent only when the set changes.
  std::vector<uint64_t> wanted;
  for (const Key key : attachedKeys_) {
    if (reactKeys_.count(key) != 0 || !nativeRows_) {
      wanted.push_back(key);
    }
  }
  std::sort(wanted.begin(), wanted.end());
  if (!windowSent_ || wanted != lastWindow_) {
    windowSent_ = true;
    lastWindow_ = wanted;
    folly::dynamic keys = folly::dynamic::array();
    for (const auto key : wanted) {
      keys.push_back(static_cast<double>(key));
    }
    emit(folly::dynamic::object("type", "window")("keys", std::move(keys))("anchorIndex", core_.anchor().index));
  }

  const auto anchor = core_.anchor();
  if (anchor.index != lastAnchorIndex_ && !frame.staged) {
    lastAnchorIndex_ = anchor.index;
    emit(folly::dynamic::object("type", "anchor")("key", static_cast<double>(anchor.key))("index", anchor.index)(
        "offset", anchor.offset));
  }
  if (frame.startReached) {
    emit(folly::dynamic::object("type", "startReached")("distance", scroll));
  }
  if (frame.endReached) {
    emit(folly::dynamic::object("type", "endReached")("distance", std::max(0.0, static_cast<double>(frame.contentSize) - scroll - lastViewport_)));
  }
  if (!frame.viewable.entered.empty() || !frame.viewable.left.empty()) {
    folly::dynamic entered = folly::dynamic::array();
    folly::dynamic left = folly::dynamic::array();
    for (const Key key : frame.viewable.entered) {
      entered.push_back(static_cast<double>(key));
    }
    for (const Key key : frame.viewable.left) {
      left.push_back(static_cast<double>(key));
    }
    emit(folly::dynamic::object("type", "viewable")("entered", std::move(entered))("left", std::move(left)));
  }
  if (viewableComputed_) {
    lastViewableAt_ = now;
  }
}

void ListController::step(LoomRenderer& renderer) {
  host_->queued.store(false);
  dirty_ = false;
  if (!configured_) {
    return;
  }
  float width = 0;
  float height = 0;
  if (!renderer.layoutSizeOf(tag_, width, height) || width <= 0 || height <= 0) {
    // The list was created in this commit and has no box yet: lay the tree out once, then read it.
    commitTree(renderer);
    if (!renderer.layoutSizeOf(tag_, width, height) || width <= 0 || height <= 0) {
      return;
    }
  }
  const float main = horizontal_ ? width : height;
  const float cross = horizontal_ ? height : width;
  lastViewport_ = main;
  lastCross_ = cross;

  syncCells(renderer);
  bool pendingPlaced = placePending(renderer);
  handleDrag(renderer);
  handlePress(renderer);
  handleRefresh(renderer);

  // Rows whose record changed are rebound in place, and re-measured.
  for (const Key key : rebindKeys_) {
    const auto found = bound_.find(key);
    const Record* rec = core_.record(key);
    if (found != bound_.end() && rec != nullptr && rec->payload != nullptr) {
      rebind(renderer, *found->second, std::static_pointer_cast<const NativeRowData>(rec->payload));
    }
  }
  rebindKeys_.clear();

  reconcileSizes(renderer);
  PlanInput input;
  input.scroll = host_->offset.load(std::memory_order_relaxed);
  input.velocity = host_->velocity.load(std::memory_order_relaxed);
  input.viewport = main;
  input.cross = cross;
  // Viewability (plan 9): on settle, and at most every 100 ms while scrolling. The interval runs from the last time it
  // was computed, not from the last step, and a list at rest always gets it: nothing steps it again once it settles.
  input.wantViewable = std::chrono::steady_clock::now() - lastViewableAt_ >= kViewableInterval ||
      std::fabs(input.velocity) < 1.0;
  viewableComputed_ = input.wantViewable;
  lastScroll_ = input.scroll;

  Frame frame;
  // A plan inside the loop can detach rows (the window moved before a layout pass), and the next round's frame no
  // longer reports them. Collect every round's detaches so none of those instances stays bound or leaks.
  std::vector<Key> detached;
  // Each round's plan updates the core's visible set, so a later round reports only what changed since the earlier one.
  // The net change over the whole step is what the app is told: a key that entered and stayed, one that left, and
  // nothing for a key that entered and left (or left and came back) within the step.
  std::unordered_set<Key> viewEntered;
  std::unordered_set<Key> viewLeft;
  // An animated far scroll releases its pre-jump inside the loop; later rounds replace `frame`, so the pre-jump's
  // offset is kept and becomes this step's batch offset. The host animation follows once the host applied it.
  bool releasedPreJump = false;
  double preJumpOffset = 0;
  for (int round = 0; round < kMaxRounds; ++round) {
    input.force = round == kMaxRounds - 1;
    frame = core_.plan(input);
    for (const Key key : frame.viewable.entered) {
      if (viewLeft.erase(key) == 0) {
        viewEntered.insert(key);
      }
    }
    for (const Key key : frame.viewable.left) {
      if (viewEntered.erase(key) == 0) {
        viewLeft.insert(key);
      }
    }
    // A staged frame keeps the old rows where they are and reports no moves, but their cross size can have changed
    // (a horizontal list whose height settles after mount, a width change mid-jump). The core has the new placement,
    // so apply the new cross size and measure at it here; otherwise the row stays pending and the jump never releases.
    bool crossReconciled = false;
    if (frame.staged) {
      // The staged diff keeps the attached placements as they were, so the size to measure at comes from this step's
      // layout, not from `attachedPlacement`.
      const char* crossKey = horizontal_ ? "height" : "width";
      const float stagedCross =
          std::max(0.0f, cross - core_.config().padCrossStart - core_.config().padCrossEnd);
      const auto reconcile = [&](Key key, Tag tag, folly::dynamic& last) {
        if (isMeasured(key, stagedCross)) {
          return;
        }
        if (!last.isObject()) {
          const Placement* placement = core_.attachedPlacement(key);
          if (placement == nullptr) {
            return;
          }
          last = placementProps(*placement, true);
          renderer.cloneNodeWithNewProps(tag, last);
        } else {
          const auto* applied = last.get_ptr(crossKey);
          if (applied == nullptr || !applied->isNumber() ||
              std::fabs(applied->asDouble() - stagedCross) >= 0.5) {
            last[crossKey] = static_cast<double>(stagedCross);
            renderer.cloneNodeWithNewProps(tag, folly::dynamic::object(crossKey, last[crossKey]));
          }
        }
        if (measuringPlacement_.count(key) == 0) {
          const Placement* placement = core_.attachedPlacement(key);
          if (placement == nullptr) {
            return;
          }
          measuring_.push_back(key);
          measuringPlacement_[key] = *placement;
        }
        crossReconciled = true;
      };
      for (auto& entry : bound_) {
        reconcile(entry.first, entry.second->base, entry.second->placement);
      }
      for (const auto& entry : reactCells_) {
        reconcile(entry.first, entry.second, cellPlacement_[entry.second]);
      }
    }
    // The rows the frame attaches or moves: created or rebound, placed, and measured when their size is unknown. A
    // layout pass reads the sizes, and the next plan places everything from them (plan 7.2, 9.2).
    for (const Key key : frame.detach) {
      attachedKeys_.erase(key);
      detached.push_back(key);
    }
    // Rows whose content arrived after they attached need one layout pass before the next plan sees their sizes.
    const bool layoutNeeded = prepare(renderer, frame) || pendingPlaced || crossReconciled;
    pendingPlaced = false;
    if (frame.hasOffset()) {
      if (animated_.active && !animated_.preJumped) {
        // The pre-jump released: place the destination's rows, then keep planning so they are attached and measured.
        animated_.preJumped = true;
        releasedPreJump = true;
        preJumpOffset = frame.setOffset;
        core_.ensurePlacedThrough(animated_.index);
        input.scroll = frame.setOffset;
        input.force = false;
        if (layoutNeeded) {
          commitTree(renderer);
          measure(renderer);
        }
        continue;
      }
      // A frame that released a jump is final; sizes read after it re-place rows in the next step.
      input.scroll = frame.setOffset;
      if (layoutNeeded) {
        commitTree(renderer);
        measure(renderer);
      }
      break;
    }
    if (!layoutNeeded) {
      if (animated_.active && animated_.preJumped) {
        tryFinishAnimatedScroll();
      }
      break;
    }
    commitTree(renderer);
    measure(renderer);
    if (animated_.active && animated_.preJumped && tryFinishAnimatedScroll()) {
      break;
    }
#ifdef LOOM_TEST_HOOKS
    const int stopAfter = testStopAfterRounds.load(std::memory_order_relaxed);
    if (testHooks_ && stopAfter > 0 && round + 1 >= stopAfter) {
      break;
    }
#endif
  }

  if (releasedPreJump && !frame.hasOffset()) {
    // The pre-jump stays this batch's offset; the animation is sent in a later step, after the host applied it.
    frame.setOffset = preJumpOffset;
  }

  // What the core moved the offset to is the host's offset from here on, so a step that runs before the host
  // republishes does not plan around the old one.
  if (frame.hasOffset()) {
    host_->offset.store(frame.setOffset, std::memory_order_relaxed);
    host_->velocity.store(0, std::memory_order_relaxed);
  } else if (frame.shift != 0) {
    host_->offset.store(host_->offset.load(std::memory_order_relaxed) + frame.shift, std::memory_order_relaxed);
  } else if (pendingOffset_.set && !pendingOffset_.animated) {
    host_->offset.store(pendingOffset_.offset, std::memory_order_relaxed);
  }

  frame.viewable.entered.assign(viewEntered.begin(), viewEntered.end());
  frame.viewable.left.assign(viewLeft.begin(), viewLeft.end());

  // The frame is final: rows that left go back to their pools, in the same batch that attaches the new ones. A key
  // that left in an earlier round and is attached again now keeps its bound instance.
  for (const Key key : detached) {
    if (core_.attachedPlacement(key) == nullptr) {
      release(renderer, key);
    }
  }
  trimPools(renderer);
  rememberAverage();
  if (!warm_ && !frame.staged) {
    warm_ = true;
  }
  // Spares created here are hidden and go out in this step's batch, so the next scroll rebinds instead of creating.
  prewarm(renderer);
  publishHostProps(renderer, frame);
  commitTree(renderer);
  emitEvents(renderer, frame, frame.hasOffset() ? frame.setOffset : input.scroll);
  if (reconcileSizes(renderer)) {
    // A row's layout settled after the plan that placed it: place everything from the corrected sizes next.
    dirty_ = true;
    if (host_->wake) {
      host_->wake();
    }
  }
  bool pendingProgress = false;
  for (const Key key : attachPending_) {
    const Record* rec = core_.record(key);
    if ((rec != nullptr && rec->payload != nullptr && nativeRows_) || reactCells_.count(key) != 0) {
      pendingProgress = true;
      break;
    }
  }
  if (pendingProgress && host_->wake) {
    // The apply budget left rows for later frames (plan 8.1): ask for the next step, which continues nearest-first.
    host_->wake();
  }
  // The measured sizes the rows reported late still need a plan; they are cheap and happen at the next scroll.
  if (!frame.need.empty() && !frame.staged) {
    dirty_ = true;
  }
  if (frame.staged || !needRecords_.empty() || !requestedRecords_.empty()) {
    // Waiting for JS (records, cells): the next ListRecords or touch op runs another step.
    dirty_ = false;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Manager

ListManager::ListManager(Submit submit) : submit_(std::move(submit)) {}

ListController& ListManager::controllerFor(Tag tag) {
  auto& slot = controllers_[tag];
  if (slot == nullptr) {
    auto host = ListInbox::get().add(tag);
    std::weak_ptr<ListManager> weak = weak_from_this();
    host->wake = [weak, tag] {
      if (auto self = weak.lock()) {
        self->wake(tag);
      }
    };
    slot = std::make_unique<ListController>(tag, std::move(host));
  }
  return *slot;
}

void ListManager::wake(Tag tag) {
  if (!submit_) {
    return;
  }
  std::weak_ptr<ListManager> weak = weak_from_this();
  submit_([weak, tag] {
    if (auto self = weak.lock()) {
      self->stepFromHost(tag);
    }
  });
}

void ListManager::stepFromHost(Tag tag) {
  const auto found = controllers_.find(tag);
  if (found != controllers_.end() && renderer_ != nullptr) {
    found->second->step(*renderer_);
  }
}

void ListManager::process(LoomRenderer& renderer, loom_commit::Commit& commit) {
  renderer_ = &renderer;
  std::vector<Tag> touched;
  for (auto& op : commit.listOps) {
    auto& controller = controllerFor(op.tag);
    switch (op.code) {
      case loom_commit::Opcode::ListConfig:
        controller.configure(op.words);
        break;
      case loom_commit::Opcode::ListSplice:
        controller.splice(op);
        break;
      case loom_commit::Opcode::ListRecords:
        controller.records(op);
        break;
      case loom_commit::Opcode::ListCommand:
        controller.command(op.words);
        break;
      default:
        break;
    }
    if (std::find(touched.begin(), touched.end(), op.tag) == touched.end()) {
      touched.push_back(op.tag);
    }
  }
  for (const Tag tag : touched) {
    controllers_[tag]->step(renderer);
  }
}

void ListManager::forget(const std::vector<Tag>& tags) {
  if (controllers_.empty()) {
    return;
  }
  for (const Tag tag : tags) {
    const auto found = controllers_.find(tag);
    if (found != controllers_.end()) {
      controllers_.erase(found);
      ListInbox::get().remove(tag);
    }
  }
}

}  // namespace facebook::react::loom_list
#endif  // LOOM_RENDERER
