/**
 * Loom's JSX types: React's, with signals accepted where the renderer binds them. Set it once in tsconfig.json:
 *
 *   {"compilerOptions": {"jsx": "react-jsx", "jsxImportSource": "react-native-loom"}}
 *
 * Then `<View style={{opacity: fade}} />` and `<Text>{count}</Text>` type-check: every prop and style value of a
 * `View` or `Text` from react-native (and a `LoomShell`) also takes a signal of its type. Other components keep their own prop types,
 * because they receive the signal object itself, not a binding. The runtime is React's (see jsx-runtime.js), so
 * Babel needs no change.
 */
import type * as React from 'react';
import type {Text, View} from 'react-native';
import type {LoomShell, ReadonlySignal} from './index';

export {Fragment, jsx, jsxs} from 'react/jsx-runtime';

/** A prop of a bound host: its value or a signal of it, at any depth of a style. */
type Bindable<T> = T extends (...args: any[]) => any
  ? T
  : T extends ReadonlyArray<infer U>
    ? ReadonlyArray<Bindable<U>>
    : T extends object
      ? {[K in keyof T]: Bindable<T[K]> | ReadonlySignal<T[K]>}
      : T;

/** The components whose props reach a native view as they are, so a signal there is bound. */
type Bound = typeof View | typeof Text | typeof LoomShell;

export namespace JSX {
  type ElementType = React.JSX.ElementType;
  interface Element extends React.JSX.Element {}
  interface ElementClass extends React.JSX.ElementClass {}
  interface ElementAttributesProperty extends React.JSX.ElementAttributesProperty {}
  interface ElementChildrenAttribute extends React.JSX.ElementChildrenAttribute {}
  type LibraryManagedAttributes<C, P> = C extends Bound
    ? Bindable<React.JSX.LibraryManagedAttributes<C, P>>
    : React.JSX.LibraryManagedAttributes<C, P>;
  interface IntrinsicAttributes extends React.JSX.IntrinsicAttributes {}
  interface IntrinsicClassAttributes<T> extends React.JSX.IntrinsicClassAttributes<T> {}
  interface IntrinsicElements extends React.JSX.IntrinsicElements {}
}
