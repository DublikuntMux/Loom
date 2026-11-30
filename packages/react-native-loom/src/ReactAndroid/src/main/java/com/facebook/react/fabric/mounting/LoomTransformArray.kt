/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

package com.facebook.react.fabric.mounting

import com.facebook.react.bridge.Dynamic
import com.facebook.react.bridge.JavaOnlyArray
import com.facebook.react.bridge.JavaOnlyMap
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.ReadableType
import java.util.ArrayList

/**
 * Loom: a transform prop as parsed ops (C++ `LoomTransform`), presented as the `ReadableArray` of
 * `{op: value}` maps a view manager receives. The maps are built only when a reader asks for them:
 * the typed apply path reads the ops directly, so an animated translation allocates nothing past
 * this object.
 *
 * [ops] holds `(op, unit)` pairs, [values] one double per op (16 for a matrix). Equality is by
 * content, also against a plain `JavaOnlyArray` of the same transform.
 */
internal class LoomTransformArray(private val ops: IntArray, private val values: DoubleArray) :
    ReadableArray {
  private var materialized: JavaOnlyArray? = null

  /**
   * A numeric translation (translateX then translateY, summed): the form the typed paint path writes
   * and then keeps updating in place on the same view, so a frame allocates nothing.
   */
  constructor(translateX: Double, translateY: Double) :
      this(intArrayOf(OP_TRANSLATE_X, UNIT_NUMBER, OP_TRANSLATE_Y, UNIT_NUMBER), doubleArrayOf(translateX, translateY))

  /** Updates a translation made by the translation constructor. */
  fun setTranslation(translateX: Double, translateY: Double) {
    values[0] = translateX
    values[1] = translateY
    materialized = null
  }

  /** Whether this is a translation made by the translation constructor. */
  val isPlainTranslation: Boolean
    get() = ops.size == 4 && ops[0] == OP_TRANSLATE_X && ops[2] == OP_TRANSLATE_Y

  val opCount: Int
    get() = ops.size / 2

  fun op(index: Int): Int = ops[index * 2]

  fun unit(index: Int): Int = ops[index * 2 + 1]

  /** True when every op is a numeric translateX/translateY: a View takes it as its translation. */
  val isTranslationOnly: Boolean
    get() {
      for (index in 0 until opCount) {
        val op = op(index)
        if ((op != OP_TRANSLATE_X && op != OP_TRANSLATE_Y) || unit(index) != UNIT_NUMBER) return false
      }
      return true
    }

  /** The summed translation, for [isTranslationOnly] transforms. */
  fun translation(): Pair<Double, Double> {
    var x = 0.0
    var y = 0.0
    var value = 0
    for (index in 0 until opCount) {
      when (op(index)) {
        OP_TRANSLATE_X -> x += values[value]
        OP_TRANSLATE_Y -> y += values[value]
      }
      value += if (op(index) == OP_MATRIX) 16 else 1
    }
    return Pair(x, y)
  }

  private fun array(): JavaOnlyArray {
    materialized?.let { return it }
    val array = JavaOnlyArray()
    var value = 0
    for (index in 0 until opCount) {
      val op = op(index)
      val map = JavaOnlyMap()
      val name = NAMES[op]
      if (op == OP_MATRIX) {
        val matrix = JavaOnlyArray()
        for (element in 0 until 16) matrix.pushDouble(values[value + element])
        map.putArray(name, matrix)
        value += 16
      } else {
        val number = values[value++]
        when (unit(index)) {
          UNIT_DEG -> map.putString(name, format(number) + "deg")
          UNIT_RAD -> map.putString(name, format(number) + "rad")
          UNIT_PERCENT -> map.putString(name, format(number) + "%")
          else -> map.putDouble(name, number)
        }
      }
      array.pushMap(map)
    }
    materialized = array
    return array
  }

  override fun size(): Int = opCount

  override fun isNull(index: Int): Boolean = false

  override fun getType(index: Int): ReadableType = ReadableType.Map

  override fun getMap(index: Int): ReadableMap? = array().getMap(index)

  override fun getArray(index: Int): ReadableArray? = array().getArray(index)

  override fun getBoolean(index: Int): Boolean = array().getBoolean(index)

  override fun getDouble(index: Int): Double = array().getDouble(index)

  override fun getInt(index: Int): Int = array().getInt(index)

  override fun getLong(index: Int): Long = array().getLong(index)

  override fun getString(index: Int): String? = array().getString(index)

  override fun getDynamic(index: Int): Dynamic = array().getDynamic(index)

  override fun toArrayList(): ArrayList<Any?> = array().toArrayList()

  override fun equals(other: Any?): Boolean =
      when {
        this === other -> true
        other is LoomTransformArray -> ops.contentEquals(other.ops) && values.contentEquals(other.values)
        other is ReadableArray -> toArrayList() == other.toArrayList()
        else -> false
      }

  override fun hashCode(): Int = 31 * ops.contentHashCode() + values.contentHashCode()

  override fun toString(): String = array().toString()

  companion object {
    // `LoomTransform::Op` and `LoomTransform::Unit`, in their C++ order.
    const val OP_PERSPECTIVE = 0
    const val OP_ROTATE = 1
    const val OP_ROTATE_X = 2
    const val OP_ROTATE_Y = 3
    const val OP_ROTATE_Z = 4
    const val OP_SCALE = 5
    const val OP_SCALE_X = 6
    const val OP_SCALE_Y = 7
    const val OP_TRANSLATE_X = 8
    const val OP_TRANSLATE_Y = 9
    const val OP_SKEW_X = 10
    const val OP_SKEW_Y = 11
    const val OP_MATRIX = 12
    const val UNIT_NUMBER = 0
    const val UNIT_DEG = 1
    const val UNIT_RAD = 2
    const val UNIT_PERCENT = 3

    private val NAMES =
        arrayOf(
            "perspective", "rotate", "rotateX", "rotateY", "rotateZ", "scale", "scaleX", "scaleY",
            "translateX", "translateY", "skewX", "skewY", "matrix")

    /** The number as JS wrote it before its unit: `45`, `0.5`. */
    private fun format(number: Double): String =
        if (number == Math.rint(number) && Math.abs(number) < 1e15) number.toLong().toString()
        else number.toString()
  }
}
