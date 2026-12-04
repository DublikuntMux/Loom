# Asynchronous text

Drawing text is one of the most expensive things the main thread does on iOS: React Native lays
out and rasterizes every paragraph in `drawRect:` on the main thread, every time its text changes.
Loom moves that work to a background queue in the common case, and keeps it on the main thread
where moving it would show.

## What draws where

| A paragraph…                                                                           | Drawn                                 | What you see                              |
| -------------------------------------------------------------------------------------- | ------------------------------------- | ----------------------------------------- |
| changes its text but keeps its size (a label, a counter, a row's content)              | in the background                     | the new text, a frame later      |
| appears for the first time                                                             | in the background                     | the text, a frame after the view |
| changes size (new text that is longer or wraps differently, LayoutAnimation, resizing) | on the main thread, in the same frame | exactly what React Native draws           |
| is selectable, has a pressed link, or contains inline views                            | on the main thread                    | exactly what React Native draws           |
| is redrawn by UIKit (trait or display-scale change)                                    | on the main thread                    | exactly what React Native draws           |

Transform and opacity animations never redraw text, so they are unaffected.

The previous drawing stays on screen until the new one is ready, and it is only kept while the
view still has the size it was drawn for, so text is never shown stretched, clipped or out of
place. Background drawings use an 8-bit bitmap unless the text uses a color outside sRGB
(Display P3), matching what UIKit's own backing stores do.

## Android

On Android (10 and later) a paragraph's text is recorded into a `RenderNode` on a background thread,
from the layout Loom already prepared off the main thread; the view then draws that recording with
one call instead of recording every glyph run on the main thread.

| A paragraph…                                                       | Drawn                                 |
| ------------------------------------------------------------------ | ------------------------------------- |
| changes its text but keeps its size                                | in the background, a frame later      |
| appears for the first time                                         | in the background, a frame later      |
| changes size                                                       | waits for its recording, same frame   |
| is selectable, has clickable spans, or spans that draw themselves  | on the main thread                    |

On an Infinix X6516 with 80 labels changing every 50 ms, the main thread's draw phase went from
12.7 ms to 2.1 ms a frame (86 to 120 frames in 6 s). Turn it off with
`adb shell setprop debug.loom.async_text 0` (read at launch).

## Cost

Moving the drawing off the main thread cuts main-thread time when many labels change at once. See
[Benchmarks](/benchmarks) for measurements.

## Switching it off

Asynchronous text is on with the Loom renderer. Two switches, read once at launch from
`NSUserDefaults` (so they also work as launch arguments):

| Key                      | Default | Effect                                                                                                |
| ------------------------ | ------- | ----------------------------------------------------------------------------------------------------- |
| `LoomAsyncText`          | `YES`   | `NO` draws all text synchronously, as React Native does                                               |
| `LoomAsyncTextFirstDraw` | `YES`   | `NO` draws a paragraph's first appearance synchronously, so text never appears a frame after its view |

```bash
# launch arguments, e.g. in an Xcode scheme
-LoomAsyncText NO
-LoomAsyncTextFirstDraw NO
```

```swift
// or from the app, before React Native starts
UserDefaults.standard.set(false, forKey: "LoomAsyncTextFirstDraw")
```

At compile time, `LOOM_IOS_ASYNC_TEXT=0` removes the feature and
`LOOM_IOS_ASYNC_TEXT_FIRST_DRAW=0` changes the first-draw default.
