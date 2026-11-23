/* Copyright (c) Meta Platforms, Inc. and affiliates. */

// LoomRenderer: first-screen snapshots — exporting the live tree, replaying a captured one and
// keeping the hydration mirror (see core/LoomSnapshot.h).

#include "LoomRendererShared.h"

#include <stdexcept>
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
      if (const auto* children = childrenOfRef(tag); children != nullptr) {
        exported.children = *children;
        pending.insert(pending.end(), children->rbegin(), children->rend());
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
  if (rootTag == 0) {
    // A renderer created for the replay has no root tag yet: without it every child edit and the
    // commit are silent no-ops (beginCommitLayout returns false when find(rootTag_) is null).
    throw std::runtime_error("snapshot replay needs the surface root tag");
  }
  validateSnapshot(snapshot);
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
  // The surface's first commit: creates the root node, sets `rootTag_`, the children, and runs the
  // full layout + mount batch a React commit runs. A bare `commit()` was a silent no-op here.
  completeRoot(rootTag, roots, /*runCommit=*/true);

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
