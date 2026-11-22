/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#include "LoomCommitReader.h"

#include <algorithm>
#include <cstdint>
#include <stdexcept>
#include <string>

#include "../core/LoomRendererInternals.h"
#include <glog/logging.h>
#include <jsi/JSIDynamic.h>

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
  CompatContext* compatContext;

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
    LOOM_JSI_OP(getValueAtIndex, 1);
    LoomWorkerProfile::passes().readJsiCount.fetch_add(1, std::memory_order_relaxed);
    LoomReadTimer timer(LoomWorkerProfile::passes().readJsiUs);
    return side.getValueAtIndex(runtime, static_cast<size_t>(index));
  }

  std::string sideString(double index) {
    auto value = sideValue(index);
    if (!value.isString()) {
      fail("a side entry is not a string");
    }
    LOOM_JSI_OP(utf8, 1);
    return value.getString(runtime).utf8(runtime);
  }

  /** An entry's value as the JS value a descriptor parses. A registered style's entries have no live `side` index. */
  jsi::Value entryValue(const Entry& entry, bool inDefinition) {
    switch (entry.kind) {
      case Kind::Number:
        return jsi::Value(entry.number);
      case Kind::True:
        return jsi::Value(true);
      case Kind::False:
        return jsi::Value(false);
      case Kind::String:
        LOOM_JSI_OP(createString, 1);
        return jsi::String::createFromUtf8(runtime, *entry.text);
      case Kind::Side:
        return inDefinition || entry.side == nullptr
            ? (entry.side != nullptr ? jsi::valueFromDynamic(runtime, *entry.side) : jsi::Value::null())
            : sideValue(entry.number);
      default:
        return jsi::Value::null();
    }
  }

  void setProp(jsi::Object& object, const Entry& entry, bool inDefinition) {
    LOOM_JSI_OP(setProperty, 1);
    object.setProperty(runtime, entry.name->c_str(), entryValue(entry, inDefinition));
  }

  /** Parses the props of a component with a descriptor of its own, from the same JS values React gave, as Fabric does. */
  std::shared_ptr<const Props> parseCompatProps(
      const Op& op,
      const ComponentDescriptor& descriptor,
      const std::shared_ptr<const Props>& previous) {
    LOOM_TRACE("loomCommit.read.boundary");
    LoomReadTimer compatTimer(LoomWorkerProfile::passes().readCompatUs);
    try {
      jsi::Object object(runtime);
      for (uint32_t i = 0; i < op.propsCount; i++) {
        setProp(object, commit.entries[op.propsBegin + i], false);
      }
      for (int32_t i = 0; i < op.styleCount; i++) {
        const auto& entry = commit.entries[op.styleBegin + i];
        if (entry.kind == Kind::StyleRef) {
          if (const auto* definition = entry.style) {
            for (const auto& inner : definition->entries) {
              setProp(object, inner, true);
            }
          }
        } else {
          setProp(object, entry, false);
        }
      }
      PropsParserContext context{commit.surface, compatContext->compat->contextContainer()};
      return descriptor.cloneProps(context, previous, RawProps(runtime, jsi::Value(runtime, object)));
    } catch (const std::exception& error) {
      LOG(ERROR) << "Loom compat: cannot parse props: " << error.what();
      return nullptr;
    }
  }

  /** Looks the IDs of an entry up in the tables, so the apply step never reads them. */
  void resolve(Entry& entry) const {
    if (entry.kind == Kind::StyleRef) {
      const auto id = static_cast<size_t>(entry.number);
      entry.style = id > 0 && id <= kMaxStyles ? tables.styles[id].get() : nullptr;
      return;
    }
    if (entry.key < tables.keys.size()) {
      entry.name = &tables.keys[entry.key];
    }
    if (entry.kind == Kind::String) {
      const auto id = static_cast<size_t>(entry.number);
      entry.text = id < tables.strings.size() ? &tables.strings[id] : nullptr;
    }
  }

  /** `count` entries, each `keyId * 8 + kind` and a value. */
  void readEntries(size_t count, std::vector<Entry>& into) {
    need(count * 2);
    for (size_t i = 0; i < count; i++) {
      const auto slot = static_cast<uint64_t>(next());
      const double value = next();
      Entry entry;
      entry.key = static_cast<uint32_t>(slot >> 3);
      entry.kind = static_cast<Kind>(slot & 7);
      entry.number = value;
      resolve(entry);
      if (entry.kind == Kind::Side) {
        folly::dynamic converted;
        LoomReadTimer timer(LoomWorkerProfile::passes().readSideUs);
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
    if (op.styleCount <= -2) {
      // A style delta: `-(count + 2)` in the count slot, then `count` entries.
      op.styleDelta = true;
      op.styleCount = -op.styleCount - 2;
    }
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
    r.tables.keys.push_back(std::move(name));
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
    r.tables.types.push_back(std::move(info));
  } else if (id > r.tables.types.size()) {
    r.fail("a type is defined out of order");
  }
}

void defineString(Reader& r) {
  r.need(2);
  const auto id = static_cast<size_t>(r.next());
  auto text = r.sideString(r.next());
  if (id == r.tables.strings.size()) {
    if (id > kMaxStrings) {
      r.fail("the string table is full");
    }
    r.tables.strings.push_back(std::move(text));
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
  if (r.tables.styles[id] == nullptr) {
    r.tables.styles[id] = std::move(style);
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
  // The type word is `typeId * 4 + flags`: bit 0, the parent follows the handle; bit 1, so does an inline raw text.
  const auto typeWord = r.nextInteger();
  op.typeId = static_cast<uint32_t>(typeWord >> 2);
  const bool hasParent = (typeWord & 1) != 0;
  const bool hasText = (typeWord & 2) != 0;
  const auto handleIndex = r.next();
  if (op.typeId == 0 || op.typeId >= r.tables.types.size()) {
    r.fail("a type is used before it is defined");
  }
  if (hasParent) {
    r.need(1);
    op.a = static_cast<Tag>(r.nextInteger());
  }
  if (hasText) {
    r.need(1);
    op.text = r.sideString(r.next());
    op.inlineText = true;
  }
  auto fiber = r.sideValue(handleIndex);
  if (!fiber.isNull() && !fiber.isUndefined()) {
    LoomReadTimer timer(LoomWorkerProfile::passes().readHandleUs);
    LoomWorkerProfile::passes().readHandleCount.fetch_add(1, std::memory_order_relaxed);
    op.handle = std::make_shared<InstanceHandle>(r.runtime, fiber, op.tag);
  }
  op.identity = ++r.nextIdentity;
  if (op.inlineText) {
    op.textIdentity = ++r.nextIdentity;
    r.commit.hasText = true;
  }
  op.typeName = r.tables.types[op.typeId].name;
  const auto& roles = r.tables.types[op.typeId].roles;
  r.commit.hasText = r.commit.hasText || roles.carriesText();
  r.readPropsBlock(op);
  if (r.compatContext != nullptr && r.compatContext->compat != nullptr) {
    if (const auto* descriptor = r.compatContext->descriptorFor(r.tables.types[op.typeId].name)) {
      op.compatProps = r.parseCompatProps(op, *descriptor, nullptr);
      (*r.compatContext->nodes)[op.tag] = {descriptor, op.compatProps};
    }
  }
}

void createTextOp(Reader& r) {
  r.need(2);
  auto& op = newOp(r, Opcode::CreateText);
  op.tag = static_cast<Tag>(r.nextInteger());
  // `textIndex * 2 + hasParent`, then the parent when there is one.
  const auto word = r.nextInteger();
  op.text = r.sideString(static_cast<double>(word >> 1));
  if ((word & 1) != 0) {
    r.need(1);
    op.a = static_cast<Tag>(r.nextInteger());
  }
  op.identity = ++r.nextIdentity;
  r.commit.hasText = true;
}

void updateOp(Reader& r) {
  r.need(1);
  auto& op = newOp(r, Opcode::Update);
  op.tag = static_cast<Tag>(r.nextInteger());
  r.readPropsBlock(op);
  if (r.compatContext != nullptr && r.compatContext->compat != nullptr) {
    auto node = r.compatContext->nodes->find(op.tag);
    if (node != r.compatContext->nodes->end()) {
      op.compatProps = r.parseCompatProps(op, *node->second.descriptor, node->second.props);
      node->second.props = op.compatProps;
    }
  }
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
    Stats* stats,
    CompatContext* compat) {
  LOOM_TRACE("loomCommit.read");
  Commit commit;
  commit.surface = surface;
  commit.ops.reserve(opsLength / 4 + 1);
  // Growth is geometric from here: a reserve per op would reallocate the whole vector every time.
  commit.entries.reserve(opsLength / 3 + 16);
  Reader reader{runtime, tables, side, side.size(runtime), defs, defs + defsLength, commit, nextIdentity, compat};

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
  commit.keyCount = static_cast<uint32_t>(tables.keys.size());
  reader.cursor = ops;
  reader.end = ops + opsLength;
  {
    LOOM_TRACE("loomCommit.read.ops");
    while (reader.cursor < reader.end) {
      const auto code = static_cast<size_t>(*reader.cursor++);
      if (code >= OpcodeCount || kOpHandlers[code] == nullptr) {
        const auto at = static_cast<long>(reader.cursor - 1 - ops);
        std::string around;
        for (long i = std::max(0L, at - 24); i < std::min<long>(static_cast<long>(opsLength), at + 8); i++) {
          around += (i == at ? " [" : " ") + std::to_string(ops[i]) + (i == at ? "]" : "");
        }
        reader.fail(("an unknown, reserved or misplaced opcode " + std::to_string(code) + " at slot " +
                     std::to_string(at) + " of " + std::to_string(opsLength) + " after" + around).c_str());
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
