# Native sources

A native value (`scroll.y.interpolate(...)`, `keyboard.height`) is an expression the UI thread evaluates
each frame and writes straight to a view's paint. Nothing goes through JavaScript or a commit. This page
covers `LoomSources`, the process-wide table behind it, and `position: 'sticky'`, which uses the same
path.

```
 JavaScript (once)                         UI thread (every frame)
 ─────────────────                         ───────────────────────
 attach(tag, sourceId)  onScroll ─────►   platform reports the source  (scrolled, pan, keyboard)
 bind(tag, {opacity: expr, ...})     ──►   LoomSources re-evaluates the views that read it
                                           and writes their paint in the same frame
```

## Sources

A source is a set of channels the platform produces on the UI thread:

- a **scroll view's** content offset (`x`, `y`), from a source in its `onScroll`;
- a **view's pan** (`x`, `y`, `active`, `vx`, `vy`, `fingers`), from a source in its `onTouchStart`; the
  translation follows the fingers' centroid, and the platform adds a pan recognizer only while a view
  produces one;
- a **view's gesture** (`scale`, `rotation`, `focalX`, `focalY`, `pressed`), also from `onTouchStart`;
  pinch, rotation and press recognizers run together, alongside the view's other touch handling;
- a **view's pointer** (`x`, `y`, `inside`), from a source in its `onPointerMove`: a hover recognizer
  on iOS, a hover listener on Android;
- the **keyboard**, a global source: channel 0 is the height in points, channel 1 the progress from 0
  to 1 of the final height. The platform tracks the keyboard only while a binding or an
  `env(keyboard-inset-height)` style reads it;
- the **safe area**, a global source with channels for top, right, bottom and left, stored even before
  anything reads it.

## Attaching

A source is a function, so it goes in an existing event prop and React Native's components need no
new props. The JS renderer attaches it when it creates or updates the host view, before any event:

- in the host view's own `onScroll`, `onTouchStart` or `onPointerMove`, where Loom also drops it from the props when
  it has no handler of its own, so the view sends no JavaScript events for it;
- in the props of the components between the host view and its nearest host parent. `ScrollView`,
  `VirtualizedList`, FlashList and LegendList pass their own handler down and call the user's from
  it, so the source is in their props, not the host's. Walking those few fibers finds it at mount.

`with()` keeps several sources and handlers in one function. A source called from a function Loom
cannot look into attaches from the event's target the first time it runs, which is a frame late.

## Expressions

JavaScript validates a binding and sends it as data. An expression is a number,
`['source', id, channel]`, an arithmetic node (`add`, `sub`, `mul`, `div`, `min`, `max`), `clamp`, or
`interpolate` with its input and output ranges and clamping per end. A color key's whole expression may
be `interpolateColor`, whose outputs are host colors mixed per channel. A malformed spec reaching native
would be a Loom bug, so native throws.

When a source changes, `LoomSources` re-evaluates only the views whose expressions read the changed
channels, and writes their paint through the platform in the same frame. With nothing bound, every
producer call is one relaxed atomic load.

## Named sources and expressions

Libraries and apps can make sources of their own. `registerNamed(name, channels)` gives a name an id (the
same name is the same id, in `0x40000000` and up, apart from the platform's own sources and the signals at
`0x80000000`). `publish(id, channel, value)` stores a value from any thread and updates what reads it
the way a signal does: paint in the UI frame, other props through the layout lane. JavaScript's `createSource`
registers through `loomSourceRegister` and publishes through `loomSourceSet`.

`compile(spec)` parses an expression once, and `valueOf` evaluates it under the table's lock, from any thread.
Followers (`timing`, `spring`) read as their target there, since a reader has no frame to step them over.
Both are in the public API as `loom::Source` and `loom::Expression`
(`react/loom/Loom.h`, API 4); see [Supporting Loom in your library](/guide/compatibility/supporting-loom#_7-native-values).

## Release springs

A pan source can spring on release. The platform reports the finger's velocity with each pan value;
on release, the value springs from there to 0, or to the snap point the velocity points at. The
platform's frame loop calls `stepSprings` each frame until every spring settles. A finger that grabs the
view mid-spring starts from where the spring is.

## Sticky views

After each commit the renderer hands every `position: 'sticky'` view's laid-out place to `LoomSources`:
its start and size along the scroll axis, its parent's content box (it never leaves it), the scroll
view's size, and whether it pins to the start or the end. Right after the batch mounts, `flushSticky`
pins the views whose geometry changed, in the same frame. Each scroll frame then moves them with the
offset. Crossing into or out of the pinned position sets the `:stuck` state.

## Style transitions

A key a native source writes (a bound key, or a sticky view's transform) never animates with
`transition`: the source owns it, and the transition code checks `LoomSources` before animating.

Code: `react/renderer/loom/core/LoomSources.h` and `LoomSources.cpp`; `src/Libraries/Renderer/loom/LoomSources.js`.
