---
aside: false
---

# Native values

<LoomDiagram name="libvalues" />

Loom's native values (scroll offsets, pans, `source.speed.mul(2)`) are numbers the UI thread evaluates every frame.
A library can take part in both directions. This needs `LOOM_API_VERSION >= 4`.

**A prop of your view follows a value, with nothing to do.** An app writes
`<YourView progress={scroll.y.interpolate([0, 300], [0, 1])} />` and Loom evaluates the expression each frame and
delivers the number to your view as a prop update, the way a React render would. Your view needs no change. Read
the prop as you always did; do not assume it only changes on renders.

Everything here belongs to a `loom::Runtime`, the Loom renderer of one React instance. Get it where you get it for
the rest of the API (`Runtime::from(rt)` on the JS thread, or from the instance's `ContextContainer` in your module's
provider). What you create ends with that instance: when the renderer is torn down (a reload, the app closing) your
sources, hooks, observers and bindings are released and a handle you still hold does nothing. A new instance starts
empty, so create them again from its `Runtime`.

**Publish a value.** Create a source, name it `vendor.library.thing`, and write to it from any thread. An app binds
props to it in JavaScript with `createSource(name, channels)` (the same name is the same source):

```cpp
auto level = loom::Source::create(runtime, "acme.audio.level", 2);  // two channels; nullopt if the name has another count
level->set(0, rms);                                                 // any thread, cheap when nothing reads it
level->set({rms, peak});                                            // or several channels at once
```

A name is one source within the instance, and its channel count is part of the name: asking for `acme.audio.level`
with another count fails (`nullopt` in C++, an error in JavaScript) instead of silently sharing one. Use the
`vendor.library.thing` form so two libraries never meet.

**Read a value.** For anything that is not a view prop (a camera, a scene parameter), take the value in JavaScript
with `toSpec(value)`, pass it to your native module as data, and compile it once:

```cpp
auto expression = loom::Expression::compile(runtime, spec);  // nullopt when the spec is malformed, newer or unknown
// on your own frame loop, any thread:
camera.yaw = expression->value();
expression->inputs();                               // the (source id, channel) pairs it reads
```

`timing` and `spring` in the expression give their target: you have no Loom frame to follow them over, so smooth
inside your own loop if you need it. A spec is versioned (`{v: 1, e: expression}`): one from a newer Loom, or with a
node this Loom does not know, does not compile, so check the result. A library written for Fabric alone keeps working:
its props only get a number now and then. In JavaScript, `isNativeValue(value)` is false without the Loom renderer, so
a library can use its own animation path there.

**Hear changes.** `observe` calls you only when the value changes, until the returned handle is destroyed. By default
it runs on the thread that changed the input, at once. Pass `loom::Thread::UI` to run it on the UI thread in its next
frame instead, in the order the changes happened. It works on a channel and on an expression:

```cpp
auto sub = level->observe(0, [](double rms) { meter.setLevel(rms); });
auto watch = expression->observe([](double yaw) { camera.setYaw(yaw); }, loom::Thread::UI);
```

**Run only while wanted.** A sensor or a decoder should not run for nobody. `onDemand` calls you with `true` when
something starts reading the source (a bound prop, an observer, a compiled expression) and with `false` when
nothing does. Loom's own keyboard tracking and the device's motion sensors work this way: they run while a bound
style, a watch or a `paint` reads them. `onDemand` also takes `loom::Thread::UI`.

```cpp
auto demand = level->onDemand([](bool wanted) { wanted ? microphone.start() : microphone.stop(); });
```

**Let a value settle.** `settle` moves a channel by itself, in Loom's frame loop, as a spring from a velocity to a
rest point, or to the nearest of several. Publishing a new value stops it. A pan's release is built from this.

```cpp
level->settle(0, {.velocity = v, .snap = {0, 100, 200}});
level->halt(0);
```

**Bind a view of your own.** `loom::Binding` binds a view's props to expressions, so Loom writes them every time an
input changes: paint in the UI frame, layout lengths and any other prop through a props patch, `transform` operations
in the same frame. A view can have several bindings (JavaScript's style bindings, yours, another library's) and they
work together. For a prop two of them bind, the most recently created one wins, and when it is destroyed the next one
takes the prop over at once. `transform` operations merge by name the same way. Destroying your handle removes only your
binding.

```cpp
auto binding = loom::Binding::bind(runtime, tag, {{"opacity", *fade}}, {{"translateY", *lift}});
```

**Values that are not numbers.** A native value is a number, and that is what keeps it cheap. For a string, a
boolean, an array or an object, a library uses a typed source and a typed expression, a separate path that does not
touch the number one. A `ValueSource` holds a `LoomValue` (Loom's prop value: scalars inline, strings and objects shared) in each channel; a `ValueExpression` is a node, `["value",
sourceId, channel]`, `["const", literal]` or `["pick", numericExpression, [node, ...]]`, where a number (a scroll offset, a
`Source` channel) chooses among typed values.

```cpp
auto label = loom::ValueSource::create(runtime, "acme.player.title", 1);  // typed: a name is numeric or typed, never both
label->set(0, "Now playing");                                             // any thread; an equal value is not an update
auto shown = loom::ValueExpression::compile(runtime, folly::dynamic::array(
    "pick", folly::dynamic::array("source", progress->id(), 0),
    folly::dynamic::array(folly::dynamic::array("const", "Loading"), folly::dynamic::array("value", label->id(), 0))));
shown->value();                                                            // "Loading", then the title once progress >= 1
auto sub = shown->observe([](const LoomValue& text) { title.setText(text.getString()); });
auto binding = loom::Binding::bindValues(runtime, tag, {{"display", *shown}});  // writes the prop now and on each change
```

`onDemand` and `observe` (with `loom::Thread::UI`) work as for numbers. Typed bindings are independent of the numeric
ones, so do not bind one key both ways. JavaScript cannot build a typed expression yet, so a library that wants a typed
value in JavaScript exposes it through its own module.

**A source per view.** Scroll offsets, pans and pinches are kinds of source: each view that wants one produces its
own, and the platform's recognizers start only for views that do. A library defines kinds the same way. In
JavaScript, `defineSourceKind(name, {channels, prop})` gives the app `kind.create()` and `kind.use()`, and the source
goes in `prop` of your view. In C++ you hear about it:

```cpp
auto kind = loom::SourceKind::define(runtime, "acme.video", 2, {
  .attach = [](Tag tag, loom::Source source) { /* hop to the main thread; publish time and duration into source */ },
  .detach = [](Tag tag) { /* stop */ },
});  // keep `kind` for as long as the library lives
```

`attach` and `detach` run on the JavaScript thread. Set `.thread = loom::Thread::UI` in the hooks to run them on the UI
thread in its next frame, where you can find the view by its tag and touch it. A kind defined after views already
produce it hears about those views at once. Names starting with `loom.` are Loom's own.

Sources are found by name within the instance; the name is the contract, so choose it once and keep it.

The example library publishes a source from a C++ thread (`publishSine`) and reads an expression back
(`readExpression`); see `examples/loom-example-library/cpp/LoomExample.cpp`.
