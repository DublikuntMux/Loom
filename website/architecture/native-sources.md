# Native sources

A native value (`scroll.y.interpolate(...)`, `keyboard.height`) is an expression the UI thread evaluates
each frame and writes straight to a view's paint. Nothing goes through JavaScript or a commit. This page
covers `LoomSources`, the table behind it, and `position: 'sticky'`, which uses the same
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
`0x80000000`); a name asked for again with another channel count is refused, and ids are never reused, so a handle
from an earlier instance cannot reach a new source. `publish(id, channel, value)` stores a value from any thread and updates what reads it
the way a signal does: paint in the UI frame, other props through the layout lane. JavaScript's `createSource`
registers through `loomSourceRegister` and publishes through `loomSourceSet`.

`compile(spec)` parses an expression once, and `valueOf` evaluates it under the table's lock, from any thread.
Followers (`timing`, `spring`) read as their target there, since a reader has no frame to step them over.
A spec is `{v: 1, e: expression}` (a bare expression is version 1); one from a newer version, or with an unknown node,
does not compile. All of this is public API (`react/loom/Loom.h`, API 4: `Source`, `SourceKind`, `Expression`,
`Binding`); see [Supporting Loom in your library](/guide/compatibility/supporting-loom#_7-native-values).

## Typed values

`LoomValues` is a second, separate path for values that are not numbers: typed sources whose channels hold a
`LoomValue` (the props' own value type, so a binding writes it with no conversion and a copy never copies contents), and typed expressions (`value`, `const`, and `pick`, which lets a numeric expression choose among
typed nodes). Nothing numeric reads it: the number fast path is the same code with the same cost, and `LoomSources`
only asks it three questions (does a typed binding own this key, a view was dropped, the instance ended). A typed source
is a named source with a `typed` flag, so a name is one kind or the other. A listener re-evaluates when a typed channel
it reads is published, or when the numeric index of a `pick` changes (through an ordinary observer), and delivers only
when the value differs from the last. A typed binding is a listener that writes its prop through the layout lane. Demand
counts a typed reader like any other, so `onDemand` works on a typed source.

## Instance lifetime

The table is one object, but what is in it belongs to one renderer instance. A library's handles (`Source`,
`Expression`, `Binding`, `SourceKind`) come from its `loom::Runtime` and record the instance's epoch. When the
instance's binding is destroyed the epoch goes up and `endInstance` empties the table of everything the instance
owned: bindings, watches, motions, named sources and their values, custom kinds, sticky state and the demand counts.
The sources' demand hooks hear that nothing is wanted, then each registration the library made (hooks, observers,
bindings) is released through the instance, so a sensor stops and a handle that outlives the instance does nothing.
The platform's own sources, kinds and recognizers stay, since they belong to the process.

## Owners

A view's bindings are kept per owner: JavaScript's style bindings are one owner, each library's `loom::Binding` its
own. For a key two owners bind, the most recently created owner wins; rebinding keeps an owner's place. When an
owner unbinds, the owners left re-apply their keys in the same call, so the view never shows a stale value from the
one that left. Transform operations merge by name across owners, and all of one owner's operations stay in order. Each
owner counts its own sources as read (demand), and a view's deletion drops every owner.

## Kinds of source

A scroll view's offset, a view's pan, gesture and pointer are kinds of per-view source: each has a name
(`loom.scroll`, `loom.pan`, `loom.gesture`, `loom.pointer`), a channel count, and hooks that run when a view starts or
stops producing it. The platform's recognizers are those hooks: they are added when a view produces the kind and
removed when it stops. A library's kind (`loom::SourceKind::define`, `defineSourceKind` in JavaScript) is the same
thing from id 16 up. JavaScript names the prop each kind's sources go in, so the renderer has no list of its own.

`LoomInput` turns the platform's pan, gesture and pointer reports into channels with only what a library has:
`sourceOf`, `publishBatch`, `read` and `settle`.

## Demand

Every binding, watch, observer and live compiled expression counts as a reader of the sources it reads. A source's
demand hook hears the first reader arrive and the last one leave, and hears at once when it is added to a source that
is already read. The platform's keyboard tracking is a demand hook of the keyboard source: it starts when a binding,
watch or style reads the keyboard and stops when none does. The motion sensors are demand hooks of the motion
channels, and a paint program reads its sources for as long as it is set.

## Settling and observing

`settle(source, channel, {to, velocity, stiffness, damping, mass, snap})` moves a channel as a spring in the
platform's frame loop (`stepSprings`) until it rests; a new value for the channel stops it. A pan's release is a
settle per axis, from the finger's velocity, to the nearest snap point it heads for, and a finger that grabs the view
mid-spring continues from where the value is. The platform's frame loop runs until every settle and follower
rests.

`observe(compiled, callback)` runs a native callback with an expression's value whenever it changes, outside the lock:
on the thread that changed an input, or with the UI option on the UI thread in its next frame.

## UI thread delivery

`postToUI(task)` queues a task and starts the platform's frame loop (the spring driver). Each frame, `stepSprings`
runs the queued tasks in order before it steps motions and followers, and the loop keeps running while tasks wait.
Observers, demand hooks and kind hooks with the UI option are delivered this way, so a library never needs a
platform thread hop of its own.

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
