/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include "LoomPropsWire.h"

#include <limits>
#include <mutex>

namespace facebook::react {

namespace {

constexpr jint kNull = 0;
constexpr jint kFalse = 1;
constexpr jint kTrue = 2;
constexpr jint kInt = 3;
constexpr jint kDouble = 4;
constexpr jint kString = 5;
constexpr jint kMap = 6;
constexpr jint kArray = 7;
constexpr jint kTransform = 8;
constexpr int kMaxDepth = 32;

/** How many key ids Java has names for (process-wide, as both tables are). */
std::mutex sentKeysMutex;
size_t sentKeys = 1;

} // namespace

void LoomPropsWire::encode(const LoomProps& props, size_t slot) {
  if (slot >= offsets_.size()) {
    offsets_.resize(slot + 1, -1);
  }
  offsets_[slot] = static_cast<jint>(data_.size());
  data_.push_back(static_cast<jint>(props.size()));
  for (const auto& entry : props) {
    data_.push_back(static_cast<jint>(entry.key));
    writeValue(entry.value, 0);
  }
}

size_t LoomPropsWire::append(const LoomProps& props) {
  const auto slot = offsets_.size();
  encode(props, slot);
  return slot;
}

void LoomPropsWire::writeString(const std::string& value, const void* identity) {
  auto [it, inserted] = stringIds_.try_emplace(identity, static_cast<jint>(strings_.size()));
  if (inserted) {
    strings_.push_back(&value);
  }
  data_.push_back(kString);
  data_.push_back(it->second);
}

jint LoomPropsWire::keyString(const std::string& key) {
  auto [it, inserted] = keyStringIds_.try_emplace(key, static_cast<jint>(strings_.size()));
  if (inserted) {
    ownedStrings_.push_back(std::make_unique<std::string>(key));
    strings_.push_back(ownedStrings_.back().get());
  }
  return it->second;
}

void LoomPropsWire::writeValue(const LoomValue& value, int depth) {
  if (depth > kMaxDepth) {
    data_.push_back(kNull);
    return;
  }
  switch (value.type()) {
    case LoomValue::Type::Null:
      data_.push_back(kNull);
      return;
    case LoomValue::Type::Bool:
      data_.push_back(value.asBool() ? kTrue : kFalse);
      return;
    case LoomValue::Type::Int: {
      const auto number = value.asInt();
      if (number >= std::numeric_limits<jint>::min() &&
          number <= std::numeric_limits<jint>::max()) {
        data_.push_back(kInt);
        data_.push_back(static_cast<jint>(number));
        return;
      }
      data_.push_back(kDouble);
      data_.push_back(static_cast<jint>(doubles_.size()));
      doubles_.push_back(static_cast<double>(number));
      return;
    }
    case LoomValue::Type::Double:
      data_.push_back(kDouble);
      data_.push_back(static_cast<jint>(doubles_.size()));
      doubles_.push_back(value.asDouble());
      return;
    case LoomValue::Type::String:
      // Keyed by the shared string object: one JS string interned once is sent once.
      retained_.push_back(value);
      writeString(value.getString(), &value.getString());
      return;
    case LoomValue::Type::Object: {
      retained_.push_back(value);
      const auto& items = value.object()->items;
      data_.push_back(kMap);
      data_.push_back(static_cast<jint>(items.size()));
      for (const auto& [key, member] : items) {
        data_.push_back(keyString(key));
        writeValue(member, depth + 1);
      }
      return;
    }
    case LoomValue::Type::Array: {
      retained_.push_back(value);
      const auto& items = value.array()->items;
      data_.push_back(kArray);
      data_.push_back(static_cast<jint>(items.size()));
      for (const auto& member : items) {
        writeValue(member, depth + 1);
      }
      return;
    }
    case LoomValue::Type::Transform: {
      const auto& transform = *value.transform();
      data_.push_back(kTransform);
      data_.push_back(static_cast<jint>(transform.operations.size()));
      for (const auto& operation : transform.operations) {
        data_.push_back(static_cast<jint>(operation.op));
        data_.push_back(static_cast<jint>(operation.unit));
        data_.push_back(static_cast<jint>(doubles_.size()));
        if (operation.op == LoomTransform::Op::Matrix) {
          const auto& matrix = transform.matrices[operation.matrix];
          doubles_.insert(doubles_.end(), matrix.begin(), matrix.end());
        } else {
          doubles_.push_back(operation.value);
        }
      }
      return;
    }
  }
  data_.push_back(kNull);
}

jni::local_ref<jobject> LoomPropsWire::toJava() const {
  static auto tableClass =
      jni::findClassStatic("com/facebook/react/fabric/mounting/LoomPropsTable");
  static auto constructor = tableClass->getConstructor<jobject(
      jintArray,
      jintArray,
      jdoubleArray,
      jni::jtypeArray<jstring>,
      jint,
      jni::jtypeArray<jstring>)>();
  auto env = jni::Environment::current();
  auto offsets = env->NewIntArray(static_cast<jsize>(offsets_.size()));
  env->SetIntArrayRegion(offsets, 0, static_cast<jsize>(offsets_.size()), offsets_.data());
  auto data = env->NewIntArray(static_cast<jsize>(data_.size()));
  env->SetIntArrayRegion(data, 0, static_cast<jsize>(data_.size()), data_.data());
  auto doubles = env->NewDoubleArray(static_cast<jsize>(doubles_.size()));
  env->SetDoubleArrayRegion(doubles, 0, static_cast<jsize>(doubles_.size()), doubles_.data());
  auto strings = jni::JArrayClass<jstring>::newArray(strings_.size());
  for (size_t index = 0; index < strings_.size(); ++index) {
    strings->setElement(index, jni::make_jstring(*strings_[index]).get());
  }
  // Names Java has not seen: every id registered since the last table. The fixed ids are sent too
  // (once): Java checks its constants against them.
  jint firstKey = 0;
  jni::local_ref<jni::JArrayClass<jstring>> keyNames;
  {
    std::lock_guard lock(sentKeysMutex);
    const auto total = LoomPropKeys::count();
    firstKey = static_cast<jint>(sentKeys);
    keyNames = jni::JArrayClass<jstring>::newArray(total > sentKeys ? total - sentKeys : 0);
    for (size_t id = sentKeys; id < total; ++id) {
      keyNames->setElement(
          id - sentKeys,
          jni::make_jstring(LoomPropKeys::nameOf(static_cast<LoomPropKey>(id))).get());
    }
    sentKeys = std::max(sentKeys, total);
  }
  auto table = tableClass->newObject(
      constructor, offsets, data, doubles, strings.get(), firstKey, keyNames.get());
  env->DeleteLocalRef(offsets);
  env->DeleteLocalRef(data);
  env->DeleteLocalRef(doubles);
  return table;
}

} // namespace facebook::react
