---
aside: false
---

# LayoutAnimation

React Native's `LayoutAnimation.configureNext(config, onAnimationDidEnd)` works on Loom, on iOS and on
Android, once [`@react-native-loom/transitions`](/reference/configuration#feature-packages) is installed. Call it before the state change; the next commit animates, natively, with no JavaScript per
frame.

```tsx
import {LayoutAnimation} from 'react-native';

function toggle() {
  LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
  setOpen(open => !open);
}
```

It applies to the first commit that follows, then it is gone. The presets (`easeInEaseOut`,
`linear`, `spring`) and your own config objects both work.

## `update`

A view that is laid out again moves and resizes from the frame it had to the new one. Views the
change pushes (siblings below a view that grows) animate too, with the same timing.

## `create`

A view that is created fades in (`property: 'opacity'`) or scales in (`'scaleX'`, `'scaleY'` or
`'scaleXY'`).

## `delete`

A view that is removed stays on screen while it fades or scales out, then it is removed. It is held
only when its removal moves no other view of its parent, so a commit that also inserts into the same
parent removes the view at once.

## Timing

`duration` and `delay` are in milliseconds. `type` is `'linear'`, `'easeIn'`, `'easeOut'`,
`'easeInEaseOut'`, `'keyboard'` or `'spring'`; a spring takes `springDamping` (0 to 1, lower
bounces more) and settles within the duration.

## `onAnimationDidEnd`

It runs on the JavaScript thread when everything the commit started has ended, or right away when
the commit started nothing.

## Reduced motion

With the `transitions` setting off, or with Reduce Motion on, every change applies at once and
`onAnimationDidEnd` still runs.

## Notes

- React Native on Android has layout animations off by default. Loom turns them on.
- `LayoutAnimation` and [`transition`](/guide/motion/style-transitions) can be used on the same
  screen. A view with `transition` animates by its own style.
