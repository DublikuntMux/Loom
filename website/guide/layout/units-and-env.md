---
aside: false
---

# Viewport units, `calc()` and `env()`

Layout lengths take CSS math as a string. Loom parses each string once natively and resolves it
before layout. When the window rotates, the safe area changes or the keyboard moves, only the views
that read that value are laid out again, with no React render.

```tsx
<View style={{width: '50vw', height: 'calc(100vh - 120)'}} />
<View style={{width: 'clamp(200, 80%, 600)'}} />
<View style={{paddingBottom: 'max(env(keyboard-inset-height), env(safe-area-inset-bottom))'}}>
  <TextInput />
</View>
```

| Part | |
| --- | --- |
| Numbers | Points, as everywhere in React Native (`px` is accepted and means the same). |
| `vw`, `vh`, `vmin`, `vmax` | Percent of the surface's width, height, smaller or larger side. |
| `env(safe-area-inset-top)` (and `-right`, `-bottom`, `-left`) | The window's safe area insets. |
| `env(keyboard-inset-height)` | The keyboard's height over the window bottom, followed every frame while it moves (interactive dismiss included). 0 when hidden. |
| `calc()`, `+ - * /` | Arithmetic. As in CSS, `+` and `-` need spaces around them. |
| `min()`, `max()`, `clamp(min, value, max)` | |

- It works in layout lengths: `width`, `height`, their min/max, `margin*`, `padding*`, `top`/`left`/
  `right`/`bottom`, `gap`, `flexBasis`. Plain numbers and percentages keep their fast path.
- A percentage resolves against the parent during layout, so it can be the whole value, the middle of
  `clamp(A, P%, B)`, or one side of `min()`/`max()`. On `width` and `height` the other values become
  the min and max. `calc(50% - 10)` is refused.
- A mistake (`'10vq'`, `'clamp(1, 2)'`) logs an error in development naming the component and what
  is wrong; the length is then left unset.
- The safe area is known before the first layout, so nothing jumps on launch.
- TypeScript: React Native's `DimensionValue` cannot be widened by a declaration, so write
  `width: '50vw' as any` (or keep the string in a `StyleSheet`).

## With the keyboard

Once a style reads `env(keyboard-inset-height)`, the layout itself makes room for the keyboard, and two
things follow it:

- A ScrollView that shrinks above the keyboard, or whose input starts editing, scrolls the focused
  input into view.
- A `LoomList` with `maintainScrollAtEnd` that rests at its end stays there while it resizes, so the
  last message of a chat sits right above the composer through the whole keyboard animation.

## `useEnv`

`useEnv(name)` gives an `env()` value as a [native value](/guide/motion/native-values), for opacity and
transforms. It starts at the current value and changes without a render.

```tsx
import {useEnv} from 'react-native-loom';

const top = useEnv('safe-area-inset-top');
<View style={{transform: [{translateY: top.multiply(0.5)}]}} />
```

It needs the Loom JS renderer, on iOS and Android.
