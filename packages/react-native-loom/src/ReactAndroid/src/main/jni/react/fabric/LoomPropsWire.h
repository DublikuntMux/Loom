/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#pragma once

#include <fbjni/fbjni.h>
#include <react/renderer/loom/props/LoomProps.h>

#include <string>
#include <unordered_map>
#include <vector>

namespace facebook::react {

/**
 * Loom: typed props for Java, one table per batch or animation frame (LoomPropsTable.kt).
 *
 * A props slot is `count (keyId value)*`. A value is
 *
 *   0 null | 1 false | 2 true | 3 int <int32> | 4 double <index into doubles>
 *   5 string <string index> | 6 map <count> (<key string index> <value>)*
 *   7 array <count> <value>* | 8 transform <count> (<op> <unit> <index into doubles>)*
 *
 * A transform op is `LoomTransform::Op`, its unit `LoomTransform::Unit`; a matrix op's index is its
 * first of 16 doubles. Key ids are `LoomPropKeys` ids: Java knows the fixed ones by constant and gets
 * the name of every other id once per process, in the first table that may use it.
 *
 * Nothing here hashes a prop name or builds a map: the encoder writes ints and doubles, and a string
 * value is shared, so it is sent once per table whatever the number of views holding it.
 */
class LoomPropsWire {
 public:
  explicit LoomPropsWire(size_t slotCount = 0) : offsets_(slotCount, -1) {
    // A frame's paint (a few numbers or a transform per view) fits without regrowing.
    data_.reserve(slotCount * 12);
    doubles_.reserve(slotCount * 4);
  }

  /** Encodes `props` into `slot` (growing the slot list when needed). */
  void encode(const LoomProps& props, size_t slot);
  /** Appends `props` as the next slot; returns its index. */
  size_t append(const LoomProps& props);

  bool empty() const {
    return data_.empty();
  }
  size_t slotCount() const {
    return offsets_.size();
  }

  /** The Java `LoomPropsTable`. */
  jni::local_ref<jobject> toJava() const;

 private:
  void writeValue(const LoomValue& value, int depth);
  void writeString(const std::string& value, const void* identity);
  jint keyString(const std::string& key);

  std::vector<jint> offsets_;
  std::vector<jint> data_;
  std::vector<double> doubles_;
  std::vector<const std::string*> strings_;
  std::unordered_map<const void*, jint> stringIds_;
  std::unordered_map<std::string, jint> keyStringIds_;
  /** Copies of strings without an owner that outlives the table (nested object keys). */
  std::vector<std::unique_ptr<std::string>> ownedStrings_;
  /** Holds the values whose strings `strings_` points into. */
  std::vector<LoomValue> retained_;
};

} // namespace facebook::react
