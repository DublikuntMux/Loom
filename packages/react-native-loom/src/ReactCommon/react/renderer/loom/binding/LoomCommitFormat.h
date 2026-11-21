/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#pragma once

// The JS renderer's commit buffer: what `loomCommit` receives, the tables it
// defines, and the decoded form the apply step works from. The writer is
// src/Libraries/Renderer/loom/LoomBuffer.js; keep the two in step.

#include <array>
#include <functional>
#include <unordered_map>
#include <atomic>
#include <cstdint>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

#include <folly/dynamic.h>
#include <react/renderer/core/ComponentDescriptor.h>
#include <react/renderer/core/InstanceHandle.h>
#include <react/renderer/core/ReactPrimitives.h>
#include <react/renderer/loom/compat/LoomCompat.h>
#include <react/renderer/loom/host/LoomPlatformTraits.h>

#if LOOM_RENDERER
namespace facebook::react::loom_commit {

// Opcodes. 14 and above are reserved (templates): the reader rejects them.
enum Opcode : int {
  DefineKey = 1,
  DefineType = 2,
  DefineString = 3,
  DefineStyle = 4,
  Create = 5,
  CreateText = 6,
  Update = 7,
  Text = 8,
  Append = 9,
  Insert = 10,
  Remove = 11,
  Hide = 12,
  Unhide = 13,
  OpcodeCount = 14,
};

// Entry kinds, the low 3 bits of an entry's first slot.
enum Kind : uint8_t {
  Number = 0,
  True = 1,
  False = 2,
  Reset = 3,
  String = 4,
  Side = 5,
  StyleRef = 6,
};

// Caps shared with the writer: interned strings and registered styles.
constexpr size_t kMaxStrings = 4096;
constexpr size_t kMaxStyles = 4096;

/** One prop or style entry. `number` is the number, a string ID or a style ID. */
struct Entry {
  uint32_t key{0};
  Kind kind{Kind::Number};
  double number{0};
  /** Objects, arrays and long strings, already converted from the JS value. */
  std::shared_ptr<const folly::dynamic> side;
};

/**
 * An append-only table. One thread appends (the JS thread, reading a commit's
 * definitions); another may read earlier entries (the worker, applying an
 * earlier commit). Entries never move or change once published, so readers
 * need no lock.
 */
template <typename T, size_t PageSize, size_t MaxPages>
class AppendOnlyTable {
 public:
  AppendOnlyTable() {
    push(T{}); // index 0 is unused
  }
  ~AppendOnlyTable() {
    for (auto& page : pages_) {
      delete[] page.load(std::memory_order_relaxed);
    }
  }
  AppendOnlyTable(const AppendOnlyTable&) = delete;
  AppendOnlyTable& operator=(const AppendOnlyTable&) = delete;

  size_t size() const {
    return size_.load(std::memory_order_acquire);
  }
  /** False when the table is full. Writer thread only. */
  bool push(T value) {
    const auto index = size_.load(std::memory_order_relaxed);
    const auto page = index / PageSize;
    if (page >= MaxPages) {
      return false;
    }
    auto* entries = pages_[page].load(std::memory_order_relaxed);
    if (entries == nullptr) {
      entries = new T[PageSize];
      pages_[page].store(entries, std::memory_order_release);
    }
    entries[index % PageSize] = std::move(value);
    size_.store(index + 1, std::memory_order_release);
    return true;
  }
  const T& operator[](size_t index) const {
    return pages_[index / PageSize].load(std::memory_order_acquire)
        [index % PageSize];
  }

 private:
  std::array<std::atomic<T*>, MaxPages> pages_{};
  std::atomic<size_t> size_{0};
};

struct TypeInfo {
  std::shared_ptr<const std::string> name;
  LoomComponentTable::Roles roles;
};

/** A registered style: parsed once, shared by every node that refers to it, immutable. */
struct StyleDefinition {
  std::vector<Entry> entries;
};

/** What the reader needs to parse the props of components that have a descriptor of their own. */
struct CompatNode {
  const ComponentDescriptor* descriptor{nullptr};
  std::shared_ptr<const Props> props;
};
/** Everything `DEFINE_*` defines, for the life of the runtime. */
class Tables {
 public:
  AppendOnlyTable<std::string, 256, 64> keys;
  AppendOnlyTable<TypeInfo, 256, 16> types;
  AppendOnlyTable<std::string, 256, 17> strings;
  /** Null until defined. Indexed by style ID. */
  std::array<std::atomic<const StyleDefinition*>, kMaxStyles + 1> styles{};
  /** Owns the definitions `styles` points to. JS thread only. */
  std::vector<std::unique_ptr<const StyleDefinition>> styleStorage;
  /** The props last parsed for each node of a component with a descriptor of its own. JS thread only. */
  std::unordered_map<Tag, CompatNode> compatNodes;
  /** Tags the renderer dropped: filled by whoever applies a commit, drained by the JS thread. */
  std::mutex droppedMutex;
  std::vector<Tag> dropped;
};

struct CompatContext {
  LoomCompat* compat{nullptr};
  std::function<const ComponentDescriptor*(const std::shared_ptr<const std::string>&)> descriptorFor;
  /** JS thread only. */
  std::unordered_map<Tag, CompatNode>* nodes{nullptr};
};

/** A decoded op. Entries live in `Commit::entries`, referenced by range. */
struct Op {
  Opcode code{Opcode::Create};
  Tag tag{0};
  Tag a{0}; // Append / Insert / Remove: the child; Insert: also `b`
  Tag b{0};
  uint32_t typeId{0};
  uint64_t identity{0};
  InstanceHandle::Shared handle;
  /** A component with a descriptor of its own: its props, parsed from the JS values on the JS thread (see LoomCompat.h). */
  std::shared_ptr<const Props> compatProps;
  std::string text;
  uint32_t propsBegin{0};
  uint32_t propsCount{0};
  /** The style section's entries; -1 when the style is unchanged. */
  int32_t styleCount{-1};
  uint32_t styleBegin{0};
};

struct Commit {
  SurfaceId surface{0};
  std::vector<Op> ops;
  std::vector<Entry> entries;
  /** The commit creates or changes text, so applying it may measure text. */
  bool hasText{false};
  /** Any prop in the commit is one the text pipeline reads. */
  bool unsafeTextProps{false};
};

/** Per-commit numbers for profiling. Filled only when profiling is on. */
struct Stats {
  uint32_t defsSlots{0};
  uint32_t opsSlots{0};
  uint32_t sideEntries{0};
  uint32_t opsByCode[OpcodeCount]{};
  double readMs{0};
  double applyMs{0};
  double submitMs{0}; // JS thread: handing the job to the worker (or running it inline)
  double rendererMs{0}; // JS thread: until the surface's renderer is found or created
  double executorMs{0}; // JS thread: resolving the UI executor
  double entryMs{0}; // JS thread: from the entry to the start of the read
  double afterReadMs{0}; // JS thread: from the end of the read to the end of the call
  uint32_t nodesCreated{0};
  uint32_t nodesUpdated{0};
  uint32_t nodesRemoved{0};
};

} // namespace facebook::react::loom_commit
#endif // LOOM_RENDERER
