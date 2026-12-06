/**
 * Opt-in types for the props and style keys Loom adds to React Native components. Add
 * `"types": ["react-native-loom/props"]` to tsconfig (or `/// <reference types="react-native-loom/props" />`)
 * to see them; without it, React Native's own types stay unchanged.
 */
import type {LoomPaint, LoomStateStyles, LoomWarp, LoomTransition, LoomWhen} from './index';

declare module 'react-native' {
  interface ViewProps {
    /** A draw list behind and in front of the children, from `paint()`; its numbers and colors may be native values. */
    paint?: LoomPaint;
    /** An effect that distorts the view and its children, from `warp.ripple()` and the others. Android 13+ and iOS; `warp.curl()` also works on every Android version. */
    warp?: LoomWarp;
  }
  interface TextProps {
    /** A draw list behind and in front of the text, from `paint()`. */
    paint?: LoomPaint;
    /** An effect that distorts the text, from `warp.ripple()` and the others. Android 13+ and iOS; `warp.curl()` also works on every Android version. */
    warp?: LoomWarp;
  }
  interface ScrollViewProps {
    /** A draw list behind and in front of the content, pinned to the visible box, from `paint()`. */
    paint?: LoomPaint;
    /** An effect that distorts the scroll view and its content, from `warp.curl()` and the others. */
    warp?: LoomWarp;
  }
  interface TextInputProps {
    /** A draw list behind and in front of the text, from `paint()`. */
    paint?: LoomPaint;
    /** An effect that distorts the input, from `warp.curl()` and the others. */
    warp?: LoomWarp;
    /** Typed and pasted text is changed to this case natively, before it shows (iOS; Android is coming). */
    textCase?: 'upper' | 'lower';
    /** Typed and pasted characters outside this set are dropped natively, before they show (iOS; Android is coming). */
    allowedCharacters?: 'digits' | 'letters' | 'alphanumeric';
  }
  interface ViewStyle extends LoomStateStyles {
    transition?: LoomTransition;
    /** Styles by the parent's laid-out size, applied in the same frame as the layout. */
    when?: ReadonlyArray<LoomWhen<ViewStyle>>;
  }
  interface TextStyle {
    when?: ReadonlyArray<LoomWhen<TextStyle>>;
  }
  interface ImageStyle extends LoomStateStyles {
    when?: ReadonlyArray<LoomWhen<ImageStyle>>;
  }
}
