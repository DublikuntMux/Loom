/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.fabric.mounting

import com.facebook.proguard.annotations.DoNotStrip
import com.facebook.react.BuildConfig
import com.facebook.react.bridge.JavaOnlyArray
import com.facebook.react.bridge.JavaOnlyMap
import com.facebook.react.bridge.ReadableMap

/**
 * Loom: the props of one Loom renderer batch, encoded as ints by the native side
 * (`LoomPropsEncoder` in FabricMountingManager.cpp).
 *
 * Reading a ReadableNativeMap goes through JNI for its keys and again for its values, which cost
 * several microseconds per view when a large update was applied. This table crosses JNI once per
 * batch and is decoded here into plain [JavaOnlyMap]s, so view managers still get a [ReadableMap].
 * Numbers are decoded as Double, like ReadableNativeMap returns them.
 */
@DoNotStrip
internal class LoomPropsTable
@DoNotStrip
constructor(
    private val offsets: IntArray,
    private val data: IntArray,
    private val strings: Array<String?>,
) {
  private var cursor = 0

  /** The props map for object slot [slot], or null when that slot carries a Java object. */
  fun mapAt(slot: Int): ReadableMap? {
    val offset = offsets.getOrNull(slot) ?: return null
    if (offset < 0) return null
    cursor = offset
    check(data[cursor++] == TYPE_MAP) { "Direct props slot $slot is not a map" }
    return readMap()
  }

  /**
   * Fills [out] from props slot [slot] and returns true when every key is one [LoomTypedViewProps]
   * holds with a plain value, a no-op setter key (`collapsable`), or a key `RCTView`'s manager has no
   * setter for (`known` is its native prop names; layout keys such as `flexDirection` are in the map
   * but ignored by the stock path too). Anything else returns false with [LoomTypedViewProps.missKey]
   * set, and the caller decodes the slot with [mapAt] as before.
   */
  fun typedViewProps(slot: Int, known: Set<String>, out: LoomTypedViewProps): Boolean {
    out.clear()
    val offset = offsets.getOrNull(slot) ?: return out.fail("noSlot")
    if (offset < 0 || data[offset] != TYPE_MAP) return out.fail("noSlot")
    cursor = offset
    cursor++
    val count = data[cursor++]
    repeat(count) {
      val key = strings[data[cursor++]]!!
      val type = data[cursor++]
      val ok = when (key) {
        "backgroundColor" -> number(type)?.let { out.hasBackgroundColor = true; out.backgroundColor = it.toInt() } != null
        "opacity" -> number(type)?.let { out.hasOpacity = true; out.opacity = it.toFloat() } != null
        "testID" -> string(type)?.let { out.testId = it } != null
        "nativeID" -> string(type)?.let { out.nativeId = it } != null
        "pointerEvents" -> string(type)?.let { out.pointerEvents = it } != null
        "overflow" -> string(type)?.let { out.overflow = it } != null
        "accessible" -> (type == TYPE_TRUE || type == TYPE_FALSE).also { if (it) { out.hasAccessible = true; out.accessible = type == TYPE_TRUE } }
        "focusable" -> (type == TYPE_TRUE || type == TYPE_FALSE).also { if (it) { out.hasFocusable = true; out.focusable = type == TYPE_TRUE } }
        "accessibilityState" -> (type == TYPE_MAP).also { if (it) out.accessibilityState = readMap() }
        "accessibilityValue" -> (type == TYPE_MAP).also { if (it) out.accessibilityValue = readMap() }
        // Their setters are no-ops, so the value is only skipped.
        "collapsable", "collapsableChildren" -> skip(type)
        "onClick" -> (type == TYPE_TRUE || type == TYPE_FALSE).also { if (it) { out.hasClick = true; out.click = type == TYPE_TRUE } }
        else -> {
          val border = out.borderIndex(key)
          if (border != null) border(type, out, border)
          else if (key in LoomTypedViewProps.NO_OP_KEYS) skip(type)
          else key !in known && skip(type)
        }
      }
      if (!ok) {
        out.record(key)
        // A profiling build keeps scanning to name every key that stops the typed path.
        if (!BuildConfig.LOOM_PROFILE) return false
        skip(type)
      }
    }
    // `accessible` and `focusable` both write the view's focusable flag, and the map path applies them in
    // HashMap order: `accessible` first up to 48 keys, `focusable` first from 49 (a 128-slot table). The
    // typed path always applies `accessible` first, so a props map that large takes the map path.
    if (count > 48 && out.hasAccessible && out.hasFocusable) out.record("focusOrder")
    return out.missKey == null
  }

  private fun number(type: Int): Double? = when (type) {
    TYPE_INT -> data[cursor++].toDouble()
    TYPE_DOUBLE -> readDouble()
    else -> null
  }

  private fun string(type: Int): String? = if (type == TYPE_STRING) strings[data[cursor++]] else null

  /** Consumes a value the typed path ignores. */
  private fun skip(type: Int): Boolean {
    when (type) {
      TYPE_NULL, TYPE_FALSE, TYPE_TRUE -> {}
      TYPE_INT, TYPE_STRING -> cursor++
      TYPE_DOUBLE -> cursor += 2
      TYPE_MAP -> readMap()
      TYPE_ARRAY -> readArray()
      else -> return false
    }
    return true
  }

  /** One value of a border width, colour or radius key; [slotIndex] says which family and entry. */
  private fun border(type: Int, out: LoomTypedViewProps, slotIndex: Int): Boolean {
    if (slotIndex < LoomTypedViewProps.COLOR_BASE) {
      val value = number(type) ?: return false
      out.borderWidths[slotIndex] = value.toFloat()
      out.borderWidthSet = out.borderWidthSet or (1 shl slotIndex)
    } else if (slotIndex < LoomTypedViewProps.RADIUS_BASE) {
      val value = number(type) ?: return false
      val index = slotIndex - LoomTypedViewProps.COLOR_BASE
      out.borderColors[index] = value.toInt()
      out.borderColorSet = out.borderColorSet or (1 shl index)
    } else {
      val index = slotIndex - LoomTypedViewProps.RADIUS_BASE
      val numeric = number(type)
      if (numeric != null) {
        out.borderRadii[index] = numeric
        out.borderRadiusText[index] = null
      } else {
        out.borderRadiusText[index] = string(type) ?: return false
      }
      out.borderRadiusSet = out.borderRadiusSet or (1 shl index)
    }
    return true
  }

  private fun readMap(): JavaOnlyMap {
    val count = data[cursor++]
    val map = JavaOnlyMap()
    repeat(count) {
      val key = strings[data[cursor++]]!!
      when (val type = data[cursor++]) {
        TYPE_NULL -> map.putNull(key)
        TYPE_FALSE -> map.putBoolean(key, false)
        TYPE_TRUE -> map.putBoolean(key, true)
        TYPE_INT -> map.putDouble(key, data[cursor++].toDouble())
        TYPE_DOUBLE -> map.putDouble(key, readDouble())
        TYPE_STRING -> map.putString(key, strings[data[cursor++]])
        TYPE_MAP -> map.putMap(key, readMap())
        TYPE_ARRAY -> map.putArray(key, readArray())
        else -> error("Unknown direct props value type $type")
      }
    }
    return map
  }

  private fun readArray(): JavaOnlyArray {
    val count = data[cursor++]
    val array = JavaOnlyArray()
    repeat(count) {
      when (val type = data[cursor++]) {
        TYPE_NULL -> array.pushNull()
        TYPE_FALSE -> array.pushBoolean(false)
        TYPE_TRUE -> array.pushBoolean(true)
        TYPE_INT -> array.pushDouble(data[cursor++].toDouble())
        TYPE_DOUBLE -> array.pushDouble(readDouble())
        TYPE_STRING -> array.pushString(strings[data[cursor++]])
        TYPE_MAP -> array.pushMap(readMap())
        TYPE_ARRAY -> array.pushArray(readArray())
        else -> error("Unknown direct props value type $type")
      }
    }
    return array
  }

  private fun readDouble(): Double {
    val high = data[cursor++].toLong() shl 32
    val low = data[cursor++].toLong() and 0xffffffffL
    return java.lang.Double.longBitsToDouble(high or low)
  }

  private companion object {
    const val TYPE_NULL = 0
    const val TYPE_FALSE = 1
    const val TYPE_TRUE = 2
    const val TYPE_INT = 3
    const val TYPE_DOUBLE = 4
    const val TYPE_STRING = 5
    const val TYPE_MAP = 6
    const val TYPE_ARRAY = 7
  }
}

/**
 * Loom: the `RCTView` props the typed create path applies without building a props map. Each field
 * is the value the property cache would hand to the same setter. Reused across creates (UI thread
 * only).
 */
internal class LoomTypedViewProps {
  var hasBackgroundColor = false
  var backgroundColor = 0
  var hasOpacity = false
  var opacity = 1f
  var testId: String? = null
  var nativeId: String? = null
  var pointerEvents: String? = null
  var overflow: String? = null
  var hasAccessible = false
  var accessible = false
  var hasClick = false
  var click = false
  var hasFocusable = false
  var focusable = false
  var accessibilityState: ReadableMap? = null
  var accessibilityValue: ReadableMap? = null

  // Index = the position in the manager's @ReactPropGroup names (width, colour, radius).
  val borderWidths = FloatArray(BORDER_WIDTH_NAMES.size)
  var borderWidthSet = 0
  val borderColors = IntArray(BORDER_COLOR_NAMES.size)
  var borderColorSet = 0
  val borderRadii = DoubleArray(BORDER_RADIUS_NAMES.size)
  val borderRadiusText = arrayOfNulls<String>(BORDER_RADIUS_NAMES.size)
  var borderRadiusSet = 0

  /** Why the last scan failed (profiling builds read it); set by [miss]. */
  var missKey: String? = null

  /** Profiling builds read every key that stopped the scan. */
  val missKeys = ArrayList<String>()

  fun record(key: String) {
    if (missKey == null) missKey = key
    if (BuildConfig.LOOM_PROFILE) missKeys.add(key)
  }

  fun fail(key: String): Boolean {
    record(key)
    return false
  }

  fun clear() {
    hasBackgroundColor = false
    hasOpacity = false
    testId = null
    nativeId = null
    pointerEvents = null
    overflow = null
    hasAccessible = false
    hasFocusable = false
    hasClick = false
    accessibilityState = null
    accessibilityValue = null
    borderWidthSet = 0
    borderColorSet = 0
    borderRadiusSet = 0
    missKey = null
    if (BuildConfig.LOOM_PROFILE) missKeys.clear()
  }

  /** The slot of a border key: widths first, then colours at [COLOR_BASE], radii at [RADIUS_BASE]. */
  fun borderIndex(key: String): Int? {
    var i = BORDER_WIDTH_NAMES.indexOf(key)
    if (i >= 0) return i
    i = BORDER_COLOR_NAMES.indexOf(key)
    if (i >= 0) return COLOR_BASE + i
    i = BORDER_RADIUS_NAMES.indexOf(key)
    return if (i >= 0) RADIUS_BASE + i else null
  }

  /** Whether `onAfterUpdateTransaction` has anything to do for these props (tags it reads). */
  val needsAfterUpdate: Boolean
    get() = testId != null || accessibilityState != null || accessibilityValue != null

  companion object {
    /** `BaseViewManager` setters with empty bodies ("handled by JSResponder"): the value is skipped. */
    val NO_OP_KEYS = hashSetOf(
        "onMoveShouldSetResponder", "onMoveShouldSetResponderCapture", "onStartShouldSetResponder",
        "onStartShouldSetResponderCapture", "onResponderGrant", "onResponderReject", "onResponderStart",
        "onResponderEnd", "onResponderRelease", "onResponderMove", "onResponderTerminate",
        "onResponderTerminationRequest", "onShouldBlockNativeResponder", "onTouchStart", "onTouchMove",
        "onTouchEnd", "onTouchCancel")
    // Same order as the @ReactPropGroup names in ReactViewManager.
    val BORDER_WIDTH_NAMES = arrayOf("borderWidth", "borderLeftWidth", "borderRightWidth", "borderTopWidth", "borderBottomWidth", "borderStartWidth", "borderEndWidth")
    val BORDER_COLOR_NAMES = arrayOf("borderColor", "borderLeftColor", "borderRightColor", "borderTopColor", "borderBottomColor", "borderStartColor", "borderEndColor", "borderBlockColor", "borderBlockEndColor", "borderBlockStartColor")
    val BORDER_RADIUS_NAMES = arrayOf("borderRadius", "borderTopLeftRadius", "borderTopRightRadius", "borderBottomRightRadius", "borderBottomLeftRadius", "borderTopStartRadius", "borderTopEndRadius", "borderBottomStartRadius", "borderBottomEndRadius", "borderEndEndRadius", "borderEndStartRadius", "borderStartEndRadius", "borderStartStartRadius")
    const val COLOR_BASE = 16
    const val RADIUS_BASE = 32
  }
}
