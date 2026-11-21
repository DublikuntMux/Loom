/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#include "LoomCommitReader.h"

#include <cstdint>
#include <stdexcept>
#include <string>

#include "../core/LoomRendererInternals.h"
#include "../worker/LoomWorkerProfile.h"
#include "LoomCommitProfile.h"

#if LOOM_RENDERER
namespace facebook::react::loom_commit {
namespace {

struct Reader {
  jsi::Runtime& runtime;
  Tables& tables;
  const jsi::Array& side;
  const size_t sideSize;
  const double* cursor;
  const double* end;
  Commit& commit;
  uint64_t& nextIdentity;

  [[noreturn]] void fail(const char* message) const {
    throw std::runtime_error(std::string("loomCommit: ") + message);
  }

  void need(size_t slots) const {
    if (static_cast<size_t>(end - cursor) < slots) {
      fail("the buffer ends inside an op");
    }
  }

  double next() {
    return *cursor++;
  }

  int64_t nextInteger() {
    return static_cast<int64_t>(next());
  }

  jsi::Value sideValue(double index) {
    if (index < 0 || index >= static_cast<double>(sideSize)) {
      fail("a side index is out of range");
    }
    return side.getValueAtIndex(runtime, static_cast<size_t>(index));
  }

  std::string sideString(double index) {
    auto value = sideValue(index);
    if (!value.isString()) {
      fail("a side entry is not a string");
    }
    return value.getString(runtime).utf8(runtime);
  }

  /** `count` entries, each `keyId * 8 + kind` and a value. */
  void readEntries(size_t count, std::vector<Entry>& into) {
    need(count * 2);
    into.reserve(into.size() + count);
    for (size_t i = 0; i < count; i++) {
      const auto slot = static_cast<uint64_t>(next());
      const double value = next();
      Entry entry;
      entry.key = static_cast<uint32_t>(slot >> 3);
      entry.kind = static_cast<Kind>(slot & 7);
      entry.number = value;
      if (entry.kind == Kind::Side) {
        folly::dynamic converted;
        loom::dynamicFromJsi(runtime, sideValue(value), converted, false);
        entry.side = std::make_shared<const folly::dynamic>(std::move(converted));
      }
      into.push_back(std::move(entry));
    }
  }

  /** A props block: the prop entries, then the style section. */
  void readPropsBlock(Op& op) {
    need(1);
    const auto propCount = static_cast<size_t>(nextInteger());
    op.propsBegin = static_cast<uint32_t>(commit.entries.size());
    op.propsCount = static_cast<uint32_t>(propCount);
    readEntries(propCount, commit.entries);
    need(1);
    op.styleCount = static_cast<int32_t>(nextInteger());
    op.styleBegin = static_cast<uint32_t>(commit.entries.size());
    if (op.styleCount > 0) {
      readEntries(static_cast<size_t>(op.styleCount), commit.entries);
    }
  }
};

using Handler = void (*)(Reader&);

// --- Definitions -----------------------------------------------------------

void defineKey(Reader& r) {
  r.need(2);
  const auto id = static_cast<size_t>(r.next());
  auto name = r.sideString(r.next());
  if (id == r.tables.keys.size()) {
    if (!r.tables.keys.push(std::move(name))) {
      r.fail("the key table is full");
    }
  } else if (id > r.tables.keys.size()) {
    r.fail("a key is defined out of order");
  }
}

void defineType(Reader& r) {
  r.need(2);
  const auto id = static_cast<size_t>(r.next());
  auto name = std::make_shared<const std::string>(r.sideString(r.next()));
  if (id == r.tables.types.size()) {
    TypeInfo info;
    info.roles = LoomPlatformTraits::current().components.classify(*name);
    info.name = std::move(name);
    if (!r.tables.types.push(std::move(info))) {
      r.fail("the type table is full");
    }
  } else if (id > r.tables.types.size()) {
    r.fail("a type is defined out of order");
  }
}

void defineString(Reader& r) {
  r.need(2);
  const auto id = static_cast<size_t>(r.next());
  auto text = r.sideString(r.next());
  if (id == r.tables.strings.size()) {
    if (!r.tables.strings.push(std::move(text))) {
      r.fail("the string table is full");
    }
  } else if (id > r.tables.strings.size()) {
    r.fail("a string is defined out of order");
  }
}

void defineStyle(Reader& r) {
  r.need(2);
  const auto id = static_cast<size_t>(r.next());
  const auto count = static_cast<size_t>(r.next());
  if (id == 0 || id > kMaxStyles) {
    r.fail("a style ID is out of range");
  }
  auto style = std::make_unique<StyleDefinition>();
  r.readEntries(count, style->entries);
  if (r.tables.styles[id].load(std::memory_order_relaxed) == nullptr) {
    r.tables.styles[id].store(style.get(), std::memory_order_release);
    r.tables.styleStorage.push_back(std::move(style));
  }
}

// --- Ops -------------------------------------------------------------------

Op& newOp(Reader& r, Opcode code) {
  r.commit.ops.emplace_back();
  auto& op = r.commit.ops.back();
  op.code = code;
  return op;
}

void createOp(Reader& r) {
  r.need(3);
  auto& op = newOp(r, Opcode::Create);
  op.tag = static_cast<Tag>(r.nextInteger());
  op.typeId = static_cast<uint32_t>(r.nextInteger());
  const auto handleIndex = r.next();
  if (op.typeId == 0 || op.typeId >= r.tables.types.size()) {
    r.fail("a type is used before it is defined");
  }
  auto fiber = r.sideValue(handleIndex);
  if (!fiber.isNull() && !fiber.isUndefined()) {
    op.handle = std::make_shared<InstanceHandle>(r.runtime, fiber, op.tag);
  }
  op.identity = ++r.nextIdentity;
  const auto& roles = r.tables.types[op.typeId].roles;
  r.commit.hasText = r.commit.hasText || roles.carriesText();
  r.readPropsBlock(op);
}

void createTextOp(Reader& r) {
  r.need(3);
  auto& op = newOp(r, Opcode::CreateText);
  op.tag = static_cast<Tag>(r.nextInteger());
  const auto textIndex = r.next();
  r.next(); // the fiber: raw text has no instance handle
  op.text = r.sideString(textIndex);
  op.identity = ++r.nextIdentity;
  r.commit.hasText = true;
}

void updateOp(Reader& r) {
  r.need(1);
  auto& op = newOp(r, Opcode::Update);
  op.tag = static_cast<Tag>(r.nextInteger());
  r.readPropsBlock(op);
}

void textOp(Reader& r) {
  r.need(2);
  auto& op = newOp(r, Opcode::Text);
  op.tag = static_cast<Tag>(r.nextInteger());
  op.text = r.sideString(r.next());
  r.commit.hasText = true;
}

void appendOp(Reader& r) {
  r.need(2);
  auto& op = newOp(r, Opcode::Append);
  op.tag = static_cast<Tag>(r.nextInteger());
  op.a = static_cast<Tag>(r.nextInteger());
}

void insertOp(Reader& r) {
  r.need(3);
  auto& op = newOp(r, Opcode::Insert);
  op.tag = static_cast<Tag>(r.nextInteger());
  op.a = static_cast<Tag>(r.nextInteger());
  op.b = static_cast<Tag>(r.nextInteger());
}

void removeOp(Reader& r) {
  r.need(2);
  auto& op = newOp(r, Opcode::Remove);
  op.tag = static_cast<Tag>(r.nextInteger());
  op.a = static_cast<Tag>(r.nextInteger());
}

void hideOp(Reader& r) {
  r.need(1);
  newOp(r, Opcode::Hide).tag = static_cast<Tag>(r.nextInteger());
}

void unhideOp(Reader& r) {
  r.need(1);
  newOp(r, Opcode::Unhide).tag = static_cast<Tag>(r.nextInteger());
}

// One table for every opcode. A definition op in the ops region, a reserved
// opcode (14 and above, templates) and an unknown one are all rejected.
constexpr Handler kOpHandlers[OpcodeCount] = {
    nullptr, // 0
    nullptr, // DefineKey: only in `defs`
    nullptr, // DefineType
    nullptr, // DefineString
    nullptr, // DefineStyle
    createOp,
    createTextOp,
    updateOp,
    textOp,
    appendOp,
    insertOp,
    removeOp,
    hideOp,
    unhideOp,
};

constexpr Handler kDefinitionHandlers[OpcodeCount] = {
    nullptr,
    defineKey,
    defineType,
    defineString,
    defineStyle,
};

} // namespace

Commit readCommit(
    jsi::Runtime& runtime,
    Tables& tables,
    SurfaceId surface,
    const double* defs,
    size_t defsLength,
    const double* ops,
    size_t opsLength,
    const jsi::Array& side,
    uint64_t& nextIdentity,
    Stats* stats) {
  LOOM_TRACE("loomCommit.read");
  Commit commit;
  commit.surface = surface;
  commit.ops.reserve(opsLength / 4 + 1);
  Reader reader{runtime, tables, side, side.size(runtime), defs, defs + defsLength, commit, nextIdentity};

  {
    LOOM_TRACE("loomCommit.read.definitions");
    while (reader.cursor < reader.end) {
      const auto code = static_cast<size_t>(*reader.cursor++);
      if (code >= OpcodeCount || kDefinitionHandlers[code] == nullptr) {
        reader.fail("an op other than a definition in the definitions");
      }
      kDefinitionHandlers[code](reader);
    }
  }
  reader.cursor = ops;
  reader.end = ops + opsLength;
  {
    LOOM_TRACE("loomCommit.read.ops");
    while (reader.cursor < reader.end) {
      const auto code = static_cast<size_t>(*reader.cursor++);
      if (code >= OpcodeCount || kOpHandlers[code] == nullptr) {
        reader.fail("an unknown, reserved or misplaced opcode");
      }
      kOpHandlers[code](reader);
      if (stats != nullptr) {
        ++stats->opsByCode[code];
      }
    }
  }
  if (stats != nullptr) {
    stats->defsSlots = static_cast<uint32_t>(defsLength);
    stats->opsSlots = static_cast<uint32_t>(opsLength);
    stats->sideEntries = static_cast<uint32_t>(reader.sideSize);
  }
  return commit;
}

} // namespace facebook::react::loom_commit
#endif // LOOM_RENDERER
