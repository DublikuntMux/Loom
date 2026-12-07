---
title: View transitions
---

# View transitions

React's `<ViewTransition>` works under Loom, animated natively in the frame the update lands in.

`ViewTransition` is part of React 19.3. React Native 0.87 is on React 19.2, which has no `ViewTransition`, so view transitions need React Native 0.88 or newer.
Wrap what should animate and make the update a transition (`startTransition`, `useDeferredValue`
or a Suspense reveal):

```tsx
import {startTransition, ViewTransition} from 'react';

<ViewTransition name="card">
  <View style={open ? styles.cardOpen : styles.card} />
</ViewTransition>

startTransition(() => setOpen(true));
```

| Case | What you see |
| --- | --- |
| Update | A view that moved or resized goes from its old frame to its new one. |
| Enter | A new view fades in. |
| Exit | A removed view fades out where it was. |
| Share | Two different views with the same `name`, one leaving and one arriving, morph into each other: the new one grows from the old one's frame while the old picture fades out over it. |

- `default="none"` (or `enter`/`exit`/`update`/`share="none"`) turns that kind off.
- Rows in a list use the same API: wrap the row in `<ViewTransition>` in LoomList, FlashList,
  LegendList or FlatList. In a list that recycles cells (FlashList, LegendList), give it
  `name={`row-${item.id}`}` so a reused cell is a new item rather than a moved one.
- Old views are captured on the UI thread right before the commit mounts, and the new ones animate
  with Core Animation, so nothing runs in JavaScript during the animation and React never waits for a
  layout. Reduced motion turns it off.

## Timing with classes

Every kind animates for 250 ms with `'ease'`. To change that, register a class and name it on the
boundary, for every kind or per kind:

```tsx
import {registerViewTransitionClass} from 'react-native-loom';

registerViewTransitionClass('slow', {duration: 600, easing: 'ease-out'});
registerViewTransitionClass('late', {delay: 150});

<ViewTransition name="card" update="slow" enter="late">
  <Card />
</ViewTransition>
```

| Option | Default | |
| --- | --- | --- |
| `duration` | `250` | Milliseconds. |
| `delay` | `0` | Milliseconds before it starts; the view holds its starting state until then. |
| `easing` | `'ease'` | `'linear'`, `'ease'`, `'ease-in'`, `'ease-out'`, `'ease-in-out'`, or a cubic-bezier `[x1, y1, x2, y2]`. |

- A class sets the timing; what animates stays the same (move, fade, morph). An exit takes the class
  of the view that leaves, the other kinds the class of the view that arrives.
- A class React picks by transition type (an object of type names to classes) works the same way.
- When a boundary has several classes, the first registered one applies. Unregistered names keep
  the default, and `'none'` turns that kind off.

Nothing animates when the user asks for less motion: Reduce Motion on iOS, animations turned off (animator duration scale 0) on Android.

It needs the Loom JS renderer, on iOS and Android.
