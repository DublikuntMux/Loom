# Text

Text is the most expensive thing a renderer lays out, and Loom keeps it off the UI thread wherever the
platform allows. This page covers how the core asks a host for text, where measurement runs, and how iOS
and Android draw text in the background.

## Text services

The core never talks to a text engine directly. A host returns a `LoomTextServices` from
`LoomHost::textServices()`, and the core resolves it once and calls it directly. The minimum is
`measureText`. Everything else is an optional capability whose default means "not supported":

- **`parseTextAttributes`**: a host with its own props parser.
- **`prepareText` and `prepareTextForMount`**: a reusable host layout. A host that draws from the
  prepared layout sets `LoomPlatformTraits::hasPreparedTextLayout`, and the same layout that was measured
  is drawn, with no second layout pass.
- **`canMeasureOnWorker`**: measurement off the UI thread.

A host that has React Native's `TextLayoutManager` and nothing else uses
`LoomTextLayoutManagerServices`, which implements the minimum and the default attribute parser on top of
it. That is how iOS and Android plug in; a desktop host can bring its own engine.

## Measurement on the worker

Yoga asks for a paragraph's size during layout, which runs on the worker. The worker measures through
text services, and the result carries the platform's layout when the host prepares one, plus where each
inline view's placeholder landed (and whether `numberOfLines` cut it off).

The text a host view needs goes out as a state update: the string is shared, never copied, so the update
moves through the worker's queue and the scheduler for the cost of a pointer. Text attributes are shared
between nodes, and `LoomPerformance.memoryCounters()` reports how many the renderer holds.

`measureText` from JavaScript uses the same services, synchronously, so its result is the size a mounted
`Text` gets.

## Asynchronous text on iOS

When a paragraph's text changes inside a box of the same size, iOS draws the new text on a background
queue and swaps it in when it's ready, instead of drawing in `drawRect:` on the main thread. A one-off
resize can redraw in the background too (`asyncTextResize`), and so can a view's first drawing
(`asyncTextFirstDraw`), where the text then appears a frame after its view. The settings are read on
every draw, so a change applies to the next one. See [Asynchronous text](/guide/rendering/async-text).

## Asynchronous text on Android

On Android 10 and later a paragraph's text is recorded into a `RenderNode` on a background thread, from the
layout the worker already prepared, and the view draws that recording with one call. Text that changes but
keeps its size, and text that appears for the first time, is recorded in the background and drawn a frame
later. Text that changes size waits for its recording, so it still lands in the same frame. Selectable text,
text with clickable spans and spans that draw themselves are drawn on the main thread.
See [Asynchronous text](/guide/rendering/async-text).

## Color transitions

A Text's `color` under `transition` animates through text attributes rather than paint; see
[Transitions](/architecture/transitions#text-color).

Code: `react/renderer/loom/text/` (`LoomTextServices.h`, `LoomTextLayoutManagerServices.h`,
`LoomTextMeasurement.h`).
