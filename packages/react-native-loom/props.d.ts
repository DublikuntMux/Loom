/**
 * Opt-in types for the props and style keys Loom adds to React Native components. Add
 * `"types": ["react-native-loom/props"]` to tsconfig (or `/// <reference types="react-native-loom/props" />`)
 * to see them; without it, React Native's own types stay unchanged.
 */
import type {LoomTransition} from './index';

declare module 'react-native' {
  interface ViewStyle {
    transition?: LoomTransition;
  }
}
