/* Copyright (c) Meta Platforms, Inc. and affiliates. */

// LoomRenderer: first-screen snapshots — exporting the live tree, replaying a captured one and
// keeping the hydration mirror (see core/LoomSnapshot.h).

#include "LoomMarks.h"
#include "LoomRendererShared.h"
#include "../binding/LoomCommitProfile.h"

#include <cstdlib>
#include <cstring>
#include <stdexcept>
#if defined(__ANDROID__)
#include <sys/system_properties.h>
#endif

#include <yoga/YGNode.h>
#include <unordered_map>
#include <unordered_set>
#include <utility>

#if LOOM_RENDERER
namespace facebook::react {

namespace {

/**
 * A snapshot is applied only when it is structurally sound: unique tags, and every child reference
 * names a node of the snapshot. Throwing here means nothing has been created yet, so a corrupt file
 * cannot leave a half-built tree on screen.
 */
void validateSnapshot(const Snapshot& snapshot) {
  if (snapshot.version != Snapshot::kVersion) {
    throw std::runtime_error("unsupported snapshot version");
  }
  std::unordered_set<Tag> tags;
  tags.reserve(snapshot.nodes.size());
  for (const auto& node : snapshot.nodes) {
    if (node.tag == 0 || !tags.insert(node.tag).second) {
      throw std::runtime_error("snapshot has a zero or duplicate tag");
    }
  }
  const auto require = [&tags](Tag tag) {
    if (tags.find(tag) == tags.end()) {
      throw std::runtime_error("snapshot references a node it does not contain");
    }
  };
  for (const auto child : snapshot.rootChildren) {
    require(child);
  }
  for (const auto& node : snapshot.nodes) {
    if (node.isText && !node.children.empty()) {
      throw std::runtime_error("a raw text node cannot have children");
    }
    for (const auto child : node.children) {
      require(child);
    }
  }
}

} // namespace

Snapshot LoomRenderer::exportSnapshot(Tag rootTag) const {
  // Viewport pruning: a snapshot only has to reproduce the first screen. Frames exist here (the
  // capture runs after layout) and are used only to decide what to drop - never stored for replay,
  // which always lays out again. Only a tail of a children list is ever dropped: the kept prefix
  // keeps every sibling's position, and an ancestor of a kept node is never dropped.
  const float windowHeight = maxHeight_ > 0 ? maxHeight_ : 800.0f;
  const float windowTopForCut = windowHeight;
  // The margin must absorb variation on relaunch (insets, a window up to ~25 % taller, row heights
  // off by a few percent), so it is at least 1.5 window heights and never fewer than 8 children past
  // the fold of a cut container; if in doubt, keep more.
  // Tunable in one place: the window plus half a screen of margin (owner: cut most of the off-screen
  // part; JS appends the rest a few hundred ms later), and at least four children past the fold so a
  // slightly taller window or a bigger inset still has replayed rows where the window now ends.
  // Tunable without a rebuild: `adb shell setprop debug.loom.prune_margin 1.25` and
  // `debug.loom.prune_min_rows 3` (iOS: LOOM_PRUNE_MARGIN / LOOM_PRUNE_MIN_ROWS in the environment).
  float kPruneMarginScreens = 1.5f;
  size_t kMinKeptPastFold = 4;
#if defined(__ANDROID__)
  {
    char value[32] = {0};
    if (__system_property_get("debug.loom.prune_margin", value) > 0) {
      const auto parsed = std::strtof(value, nullptr);
      if (parsed > 0.1f && parsed < 10.0f) {
        kPruneMarginScreens = parsed;
      }
    }
    std::memset(value, 0, sizeof(value));
    if (__system_property_get("debug.loom.prune_min_rows", value) > 0) {
      const auto parsed = std::strtol(value, nullptr, 10);
      if (parsed >= 0 && parsed <= 100) {
        kMinKeptPastFold = static_cast<size_t>(parsed);
      }
    }
  }
#else
  if (const char* value = std::getenv("LOOM_PRUNE_MARGIN"); value != nullptr) {
    const auto parsed = std::strtof(value, nullptr);
    if (parsed > 0.1f && parsed < 10.0f) {
      kPruneMarginScreens = parsed;
    }
  }
  if (const char* value = std::getenv("LOOM_PRUNE_MIN_ROWS"); value != nullptr) {
    const auto parsed = std::strtol(value, nullptr, 10);
    if (parsed >= 0 && parsed <= 100) {
      kMinKeptPastFold = static_cast<size_t>(parsed);
    }
  }
#endif
  const float limitY = windowHeight * kPruneMarginScreens;
  LoomMarks::trace(
      "snapshot prune config",
      "window=" + std::to_string(static_cast<int>(windowHeight)) + " margin_screens=" +
          std::to_string(static_cast<int>(kPruneMarginScreens * 100)) + " min_past_fold=" +
          std::to_string(kMinKeptPastFold));
  std::unordered_map<Tag, std::vector<Tag>> keptChildren;
  size_t prunedTotal = 0;
  size_t keptTotal = 0;
  std::unordered_map<Tag, float> absoluteTop;
  {
    std::vector<std::pair<Tag, float>> stack;
    if (const auto* rootKids = childrenOfRef(rootTag); rootKids != nullptr) {
      for (auto it = rootKids->rbegin(); it != rootKids->rend(); ++it) {
        stack.push_back({*it, 0.0f});
      }
    }
    while (!stack.empty()) {
      const auto [tag, parentTop] = stack.back();
      stack.pop_back();
      const auto* node = find(tag);
      const float top = parentTop +
          (node != nullptr && node->yogaNode != nullptr ? YGNodeLayoutGetTop(node->yogaNode) : 0.0f);
      absoluteTop[tag] = top;
      const auto* children = find(tag) != nullptr ? childrenOfRef(tag) : nullptr;
      if (children == nullptr) {
        continue;
      }
      // A container is cut only when its layout does not depend on the children after the cut:
      // a `justifyContent` other than flex-start distributes the free space based on the whole set,
      // so cutting its tail would move what stays.
      if (node != nullptr && node->yogaNode != nullptr) {
        const auto justify = YGNodeStyleGetJustifyContent(node->yogaNode);
        if (justify != YGJustifyFlexStart && justify != YGJustifySpaceBetween) {
          LoomMarks::trace(
              "prune skipped",
              "parent=" + std::to_string(tag) + " reason=justify-" + std::to_string(static_cast<int>(justify)));
          keptChildren[tag] = *children;
          for (auto it = children->rbegin(); it != children->rend(); ++it) {
            stack.push_back({*it, top});
          }
          continue;
        }
      }
      size_t keep = 0;
      size_t firstPastFold = 0;
      bool sawPastFold = false;
      for (size_t index = 0; index < children->size(); index++) {
        const auto child = (*children)[index];
        const auto* childNode = find(child);
        const float childTop = top + (childNode != nullptr && childNode->yogaNode != nullptr
                ? YGNodeLayoutGetTop(childNode->yogaNode)
                : 0.0f);
        if (childTop <= windowTopForCut) {
          keep = index + 1;
        } else if (!sawPastFold) {
          sawPastFold = true;
          firstPastFold = index;
        }
        if (childTop <= limitY) {
          keep = index + 1;
        }
      }
      // At least kMinKeptPastFold children past the fold stay, so a slightly taller window on the
      // next launch still has replayed rows where the window now ends.
      if (sawPastFold) {
        keep = std::max(keep, std::min(children->size(), firstPastFold + kMinKeptPastFold));
      }
      std::vector<Tag> kept(children->begin(), children->begin() + static_cast<long>(keep));
      if (keep < children->size()) {
        prunedTotal += children->size() - keep;
        LoomMarks::trace(
            "snapshot pruned",
            "parent=" + std::to_string(tag) + " dropped=" +
                std::to_string(children->size() - keep) + " kept=" + std::to_string(keep));
      }
      keptTotal += keep;
      for (auto it = kept.rbegin(); it != kept.rend(); ++it) {
        stack.push_back({*it, top});
      }
      keptChildren[tag] = std::move(kept);
    }
  }

  Snapshot snapshot;
  snapshot.version = Snapshot::kVersion;
  snapshot.capturedAtMs = snapshotNowMs();

  const auto* rootChildren = childrenOfRef(rootTag);
  if (rootChildren != nullptr) {
    snapshot.rootChildren = *rootChildren;
  }
  if (snapshot.rootChildren.empty()) {
    return snapshot;
  }

  LoomMarks::trace(
      "snapshot prune totals",
      "kept=" + std::to_string(keptTotal) + " dropped=" + std::to_string(prunedTotal));
  // Preorder, parents before children: a replay creates the nodes in this order.
  std::vector<Tag> pending(snapshot.rootChildren.rbegin(), snapshot.rootChildren.rend());
  while (!pending.empty()) {
    const Tag tag = pending.back();
    pending.pop_back();
    if (const auto* node = find(tag)) {
      SnapshotNode exported;
      exported.tag = node->tag;
      exported.componentName = node->componentName.str();
      exported.props = node->props;
      const auto kept = keptChildren.find(tag);
      if (kept != keptChildren.end()) {
        exported.children = kept->second;
        pending.insert(pending.end(), kept->second.rbegin(), kept->second.rend());
      }
      snapshot.nodes.push_back(std::move(exported));
      continue;
    }
    if (const auto* leaf = findRawText(tag)) {
      SnapshotNode exported;
      exported.tag = leaf->tag;
      exported.componentName = "RCTRawText";
      exported.isText = true;
      exported.text = leaf->text;
      snapshot.nodes.push_back(std::move(exported));
    }
  }
  return snapshot;
}

void LoomRenderer::replaySnapshot(const Snapshot& snapshot, Tag tagOffset, Tag rootTag) {
  LOOM_TRACE("loom.snapshot.replay");
  if (rootTag == 0) {
    // A renderer created for the replay has no root tag yet: without it every child edit and the
    // commit are silent no-ops (beginCommitLayout returns false when find(rootTag_) is null).
    throw std::runtime_error("snapshot replay needs the surface root tag");
  }
  validateSnapshot(snapshot);
  const auto replayStart = std::chrono::steady_clock::now();
  auto elapsed = [&replayStart] {
    return std::chrono::duration<double, std::milli>(
               std::chrono::steady_clock::now() - replayStart)
        .count();
  };
  for (const auto& node : snapshot.nodes) {
    const Tag tag = node.tag + tagOffset;
    if (node.isText) {
      createRawTextNode(tag, node.text);
    } else {
      // No instance handle: these nodes exist before JS, and an event on one is dropped until JS
      // hydrates it and an `Adopt` op gives it the real handle.
      createNode(tag, node.componentName, node.props, nullptr);
    }
  }
  LoomMarks::trace(
      "replay stage", "create_nodes_ms=" + std::to_string(static_cast<int>(elapsed())));
  for (const auto& node : snapshot.nodes) {
    if (node.children.empty()) {
      continue;
    }
    std::vector<Tag> children;
    children.reserve(node.children.size());
    for (const auto child : node.children) {
      children.push_back(child + tagOffset);
    }
    setChildren(node.tag + tagOffset, children);
  }

  std::vector<Tag> roots;
  roots.reserve(snapshot.rootChildren.size());
  for (const auto child : snapshot.rootChildren) {
    roots.push_back(child + tagOffset);
  }
  const auto afterChildren = elapsed();
  LoomMarks::trace(
      "replay stage", "set_children_ms=" + std::to_string(static_cast<int>(afterChildren)));
  // The surface's first commit: creates the root node, sets `rootTag_`, the children, and runs the
  // full layout + mount batch a React commit runs. A bare `commit()` was a silent no-op here.
  completeRoot(rootTag, roots, /*runCommit=*/true);
  LoomMarks::trace(
      "replay stage",
      "complete_root_ms=" + std::to_string(static_cast<int>(elapsed() - afterChildren)));

  SnapshotMirror mirror;
  mirror.rootChildren = std::move(roots);
  mirror.nodes.reserve(snapshot.nodes.size());
  for (const auto& node : snapshot.nodes) {
    SnapshotNode mirrored;
    mirrored.tag = node.tag + tagOffset;
    mirrored.componentName = node.componentName;
    mirrored.jsType = node.jsType;
    mirrored.propsHash = node.propsHash;
    mirrored.text = node.text;
    mirrored.isText = node.isText;
    mirrored.children.reserve(node.children.size());
    for (const auto child : node.children) {
      mirrored.children.push_back(child + tagOffset);
    }
    mirror.nodes.push_back(std::move(mirrored));
  }
  hydrationMirror_ = std::move(mirror);
}

std::optional<SnapshotMirror> LoomRenderer::takeHydrationMirror() {
  auto mirror = std::move(hydrationMirror_);
  hydrationMirror_.reset();
  return mirror;
}

} // namespace facebook::react

#endif // LOOM_RENDERER
