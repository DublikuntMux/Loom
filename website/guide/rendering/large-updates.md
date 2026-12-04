# Large updates and transitions

With JavaScript on the main thread, rendering competes with drawing. Loom keeps frames
flowing for work that can be split:

- **`startTransition` updates** are rendered in slices of a few milliseconds. Between slices,
  Loom hands the main thread back to Android so a pending frame can draw, then continues. A
  large update that would freeze animations instead lands over a few frames while animations
  keep running.
- **Urgent updates** (a plain `setState` outside a transition, event handlers) are never split:
  the user is waiting for their result.

```tsx
import {startTransition} from 'react';

function onFilterChange(query: string) {
  setQuery(query); // urgent: the input updates immediately
  startTransition(() => {
    setResults(filter(allItems, query)); // large: rendered in slices
  });
}
```

Slicing applies in main-thread mode. In background mode the render runs beside frames and needs no
slicing; see [Choosing a mode](/guide/start/modes).
