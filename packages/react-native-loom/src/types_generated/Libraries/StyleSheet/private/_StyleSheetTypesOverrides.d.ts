/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @generated SignedSource<<8fb65dc8b721d7ad1bc6813ad116802e>>
 *
 * This file was translated from Flow by scripts/js-api/build-types/index.js.
 * Original file: packages/react-native/Libraries/StyleSheet/private/_StyleSheetTypesOverrides.js
 */

import type { LoomNativeValue, ReadonlySignal } from "react-native-loom";
import type AnimatedNode from "../../Animated/nodes/AnimatedNode";
import type { DimensionValue, ____ColorValue_Internal } from "../StyleSheetTypes";
import type { ____TransformStyle_Internal } from "./_TransformStyle";

// Loom's additions. A style value can be a native value (`scroll.y.interpolate(...)`), a Loom signal or an Animated
// value, which a plain View takes where React Native's own types allow only a number or string. They apply only when the app's
// types resolve `react-native` to Loom's tree (see the Loom docs on TypeScript).
type LoomNumber = number | LoomNativeValue | ReadonlySignal<number> | AnimatedNode;
type LoomLength = DimensionValue | LoomNativeValue | ReadonlySignal<number | string> | AnimatedNode;
type LoomColor = ____ColorValue_Internal | LoomNativeValue | ReadonlySignal<____ColorValue_Internal> | AnimatedNode;
type LoomTransformKey = "perspective" | "rotate" | "rotateX" | "rotateY" | "rotateZ" | "scale" | "scaleX" | "scaleY" | "translateX" | "translateY" | "skewX" | "skewY";
type LoomTransformOperation = { [K in LoomTransformKey]: { readonly [P in K]: number | string | LoomNativeValue | ReadonlySignal<number | string> | AnimatedNode } }[LoomTransformKey];
type LoomLiveStyle = Readonly<{
  opacity?: LoomNumber | undefined;
  shadowOpacity?: LoomNumber | undefined;
  shadowRadius?: LoomNumber | undefined;
  elevation?: LoomNumber | undefined;
  borderRadius?: LoomNumber | undefined;
  borderTopLeftRadius?: LoomNumber | undefined;
  borderTopRightRadius?: LoomNumber | undefined;
  borderBottomLeftRadius?: LoomNumber | undefined;
  borderBottomRightRadius?: LoomNumber | undefined;
  flex?: LoomNumber | undefined;
  flexGrow?: LoomNumber | undefined;
  flexShrink?: LoomNumber | undefined;
  gap?: LoomNumber | undefined;
  rowGap?: LoomNumber | undefined;
  columnGap?: LoomNumber | undefined;
  flexBasis?: LoomLength | undefined;
  width?: LoomLength | undefined;
  height?: LoomLength | undefined;
  minWidth?: LoomLength | undefined;
  maxWidth?: LoomLength | undefined;
  minHeight?: LoomLength | undefined;
  maxHeight?: LoomLength | undefined;
  top?: LoomLength | undefined;
  left?: LoomLength | undefined;
  right?: LoomLength | undefined;
  bottom?: LoomLength | undefined;
  margin?: LoomLength | undefined;
  marginHorizontal?: LoomLength | undefined;
  marginVertical?: LoomLength | undefined;
  marginTop?: LoomLength | undefined;
  marginRight?: LoomLength | undefined;
  marginBottom?: LoomLength | undefined;
  marginLeft?: LoomLength | undefined;
  padding?: LoomLength | undefined;
  paddingHorizontal?: LoomLength | undefined;
  paddingVertical?: LoomLength | undefined;
  paddingTop?: LoomLength | undefined;
  paddingRight?: LoomLength | undefined;
  paddingBottom?: LoomLength | undefined;
  paddingLeft?: LoomLength | undefined;
  backgroundColor?: LoomColor | undefined;
  borderColor?: LoomColor | undefined;
  position?: "absolute" | "relative" | "static" | "sticky" | undefined;
  display?: "none" | "flex" | ReadonlySignal<"none" | "flex"> | undefined;
  transform?: ReadonlyArray<NonNullable<____TransformStyle_Internal["transform"]>[number] | LoomTransformOperation> | string | undefined;
}>;
export type ____DangerouslyImpreciseStyle_InternalOverrides = Readonly<{}>;
export type ____ImageStyle_InternalOverrides = Readonly<{}>;
export type ____ShadowStyle_InternalOverrides = Readonly<{}>;
export type ____TextStyle_InternalOverrides = Readonly<{
  color?: LoomColor | undefined;
  fontSize?: LoomNumber | undefined;
  letterSpacing?: LoomNumber | undefined;
  lineHeight?: LoomNumber | undefined;
}>;
export type ____ViewStyle_InternalOverrides = LoomLiveStyle;
