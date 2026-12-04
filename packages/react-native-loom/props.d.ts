/**
 * Opt-in types for the props and style keys Loom adds to React Native components. Add
 * `"types": ["react-native-loom/props"]` to tsconfig (or `/// <reference types="react-native-loom/props" />`)
 * to see them; without it, React Native's own types stay unchanged.
 */
import type {LoomPanSource, LoomScrollSource, LoomStateStyles, LoomTransition, LoomWhen} from './index';

declare module 'react-native' {
  interface TextInputProps {
    /** Typed and pasted text is changed to this case natively, before it shows (iOS; Android is coming). */
    textCase?: 'upper' | 'lower';
    /** Typed and pasted characters outside this set are dropped natively, before they show (iOS; Android is coming). */
    allowedCharacters?: 'digits' | 'letters' | 'alphanumeric';
  }
  interface ScrollViewProps {
    /** Makes this scroll view produce the source's `x`/`y` (its content offset), natively every frame. */
    scrollSource?: LoomScrollSource;
  }
  interface ViewProps {
    /** Makes this view produce the source's pan translation, natively every frame. */
    panSource?: LoomPanSource;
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
