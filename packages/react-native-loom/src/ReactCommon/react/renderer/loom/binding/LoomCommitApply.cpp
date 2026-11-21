/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#include "LoomCommitApply.h"

#include <glog/logging.h>

#include <algorithm>
#include <chrono>
#include <unordered_set>

#include "../worker/LoomWorkerProfile.h"
#include "LoomCommitProfile.h"

#if LOOM_RENDERER
namespace facebook::react::loom_commit {
namespace {

folly::dynamic toDynamic(const Tables& tables, const Entry& entry) {
  switch (entry.kind) {
    case Kind::Number:
      return entry.number;
    case Kind::True:
      return true;
    case Kind::False:
      return false;
    case Kind::String:
      return tables.strings[static_cast<size_t>(entry.number)];
    case Kind::Side:
      return entry.side != nullptr ? *entry.side : folly::dynamic(nullptr);
    case Kind::Reset:
    case Kind::StyleRef:
      break;
  }
  return nullptr;
}

bool sameValue(const Entry& a, const Entry& b) {
  if (a.kind != b.kind) {
    return false;
  }
  switch (a.kind) {
    case Kind::Number:
    case Kind::String:
      return a.number == b.number;
    case Kind::True:
    case Kind::False:
    case Kind::Reset:
      return true;
    case Kind::Side:
      return a.side == b.side ||
          (a.side != nullptr && b.side != nullptr && *a.side == *b.side);
    case Kind::StyleRef:
      break;
  }
  return false;
}

void ensureScratch(SurfaceState& state, size_t keyCount) {
  if (state.mergedSlot.size() < keyCount) {
    state.mergedSlot.resize(keyCount, 0);
    state.mergedStamp.resize(keyCount, 0);
    state.baselineSlot.resize(keyCount, 0);
    state.baselineStamp.resize(keyCount, 0);
  }
}

/** One layer entry into the merged list: the last layer that has a key wins, `Reset` removes it. */
void mergeLayer(
    const Tables& tables,
    SurfaceState& state,
    const Entry& entry,
    std::vector<Entry>& merged) {
  if (entry.kind == Kind::StyleRef) {
    const auto id = static_cast<size_t>(entry.number);
    const auto* definition = id <= kMaxStyles
        ? tables.styles[id].load(std::memory_order_acquire)
        : nullptr;
    if (definition != nullptr) {
      for (const auto& inner : definition->entries) {
        mergeLayer(tables, state, inner, merged);
      }
    }
    return;
  }
  if (entry.key >= state.mergedSlot.size()) {
    return;
  }
  if (state.mergedStamp[entry.key] == state.stamp) {
    merged[state.mergedSlot[entry.key]] = entry;
  } else {
    state.mergedStamp[entry.key] = state.stamp;
    state.mergedSlot[entry.key] = static_cast<uint32_t>(merged.size());
    merged.push_back(entry);
  }
}

/** The style section as one flattened list, in the order keys first appeared. */
std::vector<Entry> mergeStyle(
    const Tables& tables,
    SurfaceState& state,
    const Entry* layers,
    size_t count) {
  LOOM_TRACE("loomCommit.apply.styleMerge");
  ensureScratch(state, tables.keys.size());
  ++state.stamp;
  std::vector<Entry> merged;
  merged.reserve(count);
  for (size_t i = 0; i < count; i++) {
    mergeLayer(tables, state, layers[i], merged);
  }
  merged.erase(
      std::remove_if(
          merged.begin(),
          merged.end(),
          [](const Entry& entry) { return entry.kind == Kind::Reset; }),
      merged.end());
  return merged;
}

/** Writes into `patch` what changed from `baseline` to `merged`, and a reset for what is gone. */
void diffStyle(
    const Tables& tables,
    SurfaceState& state,
    const std::vector<Entry>& merged,
    const std::vector<Entry>& baseline,
    folly::dynamic& patch) {
  LOOM_TRACE("loomCommit.apply.styleDiff");
  ++state.stamp;
  for (size_t i = 0; i < baseline.size(); i++) {
    state.baselineStamp[baseline[i].key] = state.stamp;
    state.baselineSlot[baseline[i].key] = static_cast<uint32_t>(i);
  }
  for (const auto& entry : merged) {
    const bool known = state.baselineStamp[entry.key] == state.stamp;
    if (!known || !sameValue(entry, baseline[state.baselineSlot[entry.key]])) {
      patch[tables.keys[entry.key]] = toDynamic(tables, entry);
    }
    state.mergedStamp[entry.key] = state.stamp; // present in the new style
  }
  for (const auto& entry : baseline) {
    if (state.mergedStamp[entry.key] != state.stamp) {
      patch[tables.keys[entry.key]] = nullptr;
    }
  }
}

bool validKey(const Tables& tables, const Entry& entry) {
  return entry.kind == Kind::StyleRef || entry.key < tables.keys.size();
}

/** The props of a `CREATE`: its top-level entries, then its style over them. */
folly::dynamic createProps(
    const Tables& tables,
    SurfaceState& state,
    const Commit& commit,
    const Op& op) {
  folly::dynamic props = folly::dynamic::object();
  const auto* entries = commit.entries.data() + op.propsBegin;
  for (uint32_t i = 0; i < op.propsCount; i++) {
    if (entries[i].kind != Kind::Reset && validKey(tables, entries[i])) {
      props[tables.keys[entries[i].key]] = toDynamic(tables, entries[i]);
    }
  }
  if (op.styleCount > 0) {
    auto merged = mergeStyle(
        tables,
        state,
        commit.entries.data() + op.styleBegin,
        static_cast<size_t>(op.styleCount));
    for (const auto& entry : merged) {
      props[tables.keys[entry.key]] = toDynamic(tables, entry);
    }
    if (!merged.empty()) {
      state.styleBaseline[op.tag] = std::move(merged);
    }
  }
  return props;
}

/** The patch of an `UPDATE`: changed props, then the style's changes over them. */
folly::dynamic updatePatch(
    const Tables& tables,
    SurfaceState& state,
    const Commit& commit,
    const Op& op) {
  folly::dynamic patch = folly::dynamic::object();
  const auto* entries = commit.entries.data() + op.propsBegin;
  for (uint32_t i = 0; i < op.propsCount; i++) {
    if (validKey(tables, entries[i])) {
      patch[tables.keys[entries[i].key]] = toDynamic(tables, entries[i]);
    }
  }
  if (op.styleCount >= 0) {
    std::vector<Entry> merged;
    if (op.styleCount > 0) {
      merged = mergeStyle(
          tables,
          state,
          commit.entries.data() + op.styleBegin,
          static_cast<size_t>(op.styleCount));
    }
    ensureScratch(state, tables.keys.size());
    auto baseline = state.styleBaseline.find(op.tag);
    static const std::vector<Entry> kNone;
    diffStyle(
        tables,
        state,
        merged,
        baseline != state.styleBaseline.end() ? baseline->second : kNone,
        patch);
    if (merged.empty()) {
      if (baseline != state.styleBaseline.end()) {
        state.styleBaseline.erase(baseline);
      }
    } else {
      state.styleBaseline[op.tag] = std::move(merged);
    }
  }
  return patch;
}

#ifndef NDEBUG
/**
 * Debug builds: every tag an op names exists or is created earlier in this
 * commit, and every ID is defined. Returns the first problem, or empty.
 */
std::string validate(
    const LoomRenderer& renderer,
    const Tables& tables,
    const Commit& commit) {
  std::unordered_set<Tag> created;
  const auto known = [&](Tag tag) {
    return created.count(tag) != 0 || renderer.exists(tag);
  };
  const auto entriesDefined = [&](const Op& op) {
    for (uint32_t i = 0; i < op.propsCount; i++) {
      if (!validKey(tables, commit.entries[op.propsBegin + i])) {
        return false;
      }
    }
    for (int32_t i = 0; i < op.styleCount; i++) {
      const auto& entry = commit.entries[op.styleBegin + i];
      if (!validKey(tables, entry) ||
          (entry.kind == Kind::StyleRef &&
           tables.styles[static_cast<size_t>(entry.number)].load() == nullptr) ||
          (entry.kind == Kind::String &&
           static_cast<size_t>(entry.number) >= tables.strings.size())) {
        return false;
      }
    }
    return true;
  };
  size_t index = 0;
  for (const auto& op : commit.ops) {
    bool ok = true;
    switch (op.code) {
      case Opcode::Create:
        ok = entriesDefined(op);
        created.insert(op.tag);
        break;
      case Opcode::CreateText:
        created.insert(op.tag);
        break;
      case Opcode::Update:
        ok = known(op.tag) && entriesDefined(op);
        break;
      case Opcode::Text:
      case Opcode::Hide:
      case Opcode::Unhide:
        ok = known(op.tag);
        break;
      case Opcode::Append:
      case Opcode::Remove:
        ok = (op.tag == commit.surface || known(op.tag)) && known(op.a);
        break;
      case Opcode::Insert:
        ok = (op.tag == commit.surface || known(op.tag)) && known(op.a) &&
            known(op.b);
        break;
      default:
        break;
    }
    if (!ok) {
      return "op " + std::to_string(index) + " (code " +
          std::to_string(static_cast<int>(op.code)) +
          ") names an unknown tag or an undefined ID";
    }
    ++index;
  }
  return {};
}
#endif

/**
 * A compat component's props, parsed by its own descriptor from the same flat
 * props the renderer holds, on top of what it parsed before. A parse that fails
 * leaves the renderer to parse the merged props itself, as the draft path does.
 */
std::shared_ptr<const Props> parseCompat(
    LoomCompat& compat,
    const ComponentDescriptor& descriptor,
    SurfaceId surface,
    const std::shared_ptr<const Props>& previous,
    const folly::dynamic& props) {
  LOOM_TRACE("loomCommit.apply.boundary");
  try {
    PropsParserContext context{surface, compat.contextContainer()};
    return descriptor.cloneProps(context, previous, RawProps(props));
  } catch (const std::exception& error) {
    LOG(ERROR) << "Loom compat: cannot parse props: " << error.what();
    return nullptr;
  }
}

void skip(ApplyResult& result, const Op& op, const char* why) {
  if (result.skippedOps++ == 0) {
    result.firstProblem = std::string(why) + " (op code " +
        std::to_string(static_cast<int>(op.code)) + ", tag " +
        std::to_string(op.tag) + ")";
  }
}

} // namespace

void applyCommit(
    LoomRenderer& renderer,
    const Tables& tables,
    SurfaceState& state,
    LoomCompat* compat,
    Commit& commit,
    ApplyResult& result,
    Stats* stats) {
  LOOM_TRACE("loomCommit.apply");
  const auto start = stats != nullptr ? std::chrono::steady_clock::now()
                                      : std::chrono::steady_clock::time_point{};
#ifndef NDEBUG
  if (auto problem = validate(renderer, tables, commit); !problem.empty()) {
    renderer.abortCommit("Invalid loomCommit buffer: " + problem);
    return;
  }
#endif
  const Tag rootTag = commit.surface;
  if (!renderer.exists(rootTag)) {
    renderer.completeRoot(rootTag, {}, /*runCommit*/ false);
  }
  const bool onlyUpdates = !commit.ops.empty() &&
      std::all_of(commit.ops.begin(), commit.ops.end(), [](const Op& op) {
        return op.code == Opcode::Update;
      });
  std::vector<std::pair<Tag, folly::dynamic>> updates;
  // Compat props wait for the end of an updates-only commit, which may take the paint-only path.
  std::vector<std::pair<Tag, std::shared_ptr<const Props>>> pendingCompat;

  for (auto& op : commit.ops) {
    switch (op.code) {
      case Opcode::Create: {
        LOOM_TRACE("loomCommit.apply.create");
        auto props = std::make_shared<const folly::dynamic>(
            createProps(tables, state, commit, op));
        std::shared_ptr<const Props> compatProps;
        if (op.compat != nullptr && compat != nullptr) {
          compatProps = parseCompat(*compat, *op.compat, commit.surface, nullptr, *props);
          state.compatNodes[op.tag] = {op.compat, compatProps};
        }
        renderer.createNode(
            op.tag,
            *tables.types[op.typeId].name,
            std::move(props),
            op.handle);
        if (compatProps != nullptr) {
          renderer.setCompatProps(op.tag, compatProps);
        }
        renderer.setIdentity(op.tag, op.identity);
        result.created.emplace_back(op.tag, op.identity);
        break;
      }
      case Opcode::CreateText:
        renderer.createRawTextNode(op.tag, std::move(op.text));
        renderer.setIdentity(op.tag, op.identity);
        result.created.emplace_back(op.tag, op.identity);
        break;
      case Opcode::Update: {
        LOOM_TRACE("loomCommit.apply.update");
        if (!renderer.exists(op.tag)) {
          skip(result, op, "update of an unknown node");
          break;
        }
        auto patch = updatePatch(tables, state, commit, op);
        if (patch.empty()) {
          break;
        }
        if (stats != nullptr) {
          ++stats->nodesUpdated;
        }
        std::shared_ptr<const Props> compatProps;
        if (auto node = state.compatNodes.find(op.tag);
            node != state.compatNodes.end() && compat != nullptr) {
          compatProps = parseCompat(
              *compat, *node->second.descriptor, commit.surface, node->second.props, patch);
          node->second.props = compatProps;
        }
        if (onlyUpdates) {
          updates.emplace_back(op.tag, std::move(patch));
          if (compatProps != nullptr) {
            pendingCompat.emplace_back(op.tag, std::move(compatProps));
          }
        } else {
          renderer.cloneNodeWithNewProps(op.tag, patch);
          if (compatProps != nullptr) {
            renderer.setCompatProps(op.tag, compatProps);
          }
        }
        break;
      }
      case Opcode::Text: {
        LOOM_TRACE("loomCommit.apply.text");
        if (renderer.exists(op.tag)) {
          renderer.updateRawText(op.tag, std::move(op.text));
        } else {
          skip(result, op, "text of an unknown node");
        }
        break;
      }
      case Opcode::Append:
      case Opcode::Insert: {
        LOOM_TRACE("loomCommit.apply.children");
        const Tag before = op.code == Opcode::Insert ? op.b : 0;
        if (!renderer.insertChildTag(op.tag, op.a, before)) {
          skip(result, op, "child insert failed");
        }
        break;
      }
      case Opcode::Remove: {
        LOOM_TRACE("loomCommit.apply.children");
        if (!renderer.removeChildTag(op.tag, op.a)) {
          skip(result, op, "child remove failed");
        } else if (stats != nullptr) {
          ++stats->nodesRemoved;
        }
        break;
      }
      case Opcode::Hide:
      case Opcode::Unhide: {
        LOOM_TRACE("loomCommit.apply.hide");
        renderer.setOffscreenHidden(op.tag, op.code == Opcode::Hide);
        break;
      }
      default:
        break;
    }
  }

  {
    LOOM_TRACE("loomCommit.apply.commit");
    if (onlyUpdates) {
      if (!updates.empty() &&
          (!pendingCompat.empty() || !renderer.tryCommitPaintOnlyProps(updates))) {
        for (const auto& [tag, patch] : updates) {
          renderer.cloneNodeWithNewProps(tag, patch);
        }
        for (const auto& [tag, props] : pendingCompat) {
          renderer.setCompatProps(tag, props);
        }
        renderer.reflow();
      }
    } else {
      // The root's children were edited above, so this only runs the commit.
      renderer.completeRoot(rootTag, renderer.childrenOf(rootTag));
    }
  }
  if (result.skippedOps != 0) {
    LOG(ERROR) << "loomCommit skipped " << result.skippedOps
               << " op(s); the first: " << result.firstProblem;
  }
  if (stats != nullptr) {
    stats->nodesCreated += static_cast<uint32_t>(result.created.size());
    stats->applyMs = std::chrono::duration<double, std::milli>(
                         std::chrono::steady_clock::now() - start)
                         .count();
  }
}

void forgetNodes(SurfaceState& state, const std::vector<Tag>& tags) {
  if (state.styleBaseline.empty() && state.compatNodes.empty()) {
    return;
  }
  for (const auto tag : tags) {
    state.styleBaseline.erase(tag);
    state.compatNodes.erase(tag);
  }
}

} // namespace facebook::react::loom_commit
#endif // LOOM_RENDERER
