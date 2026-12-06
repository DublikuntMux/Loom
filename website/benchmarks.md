# Benchmarks

All numbers are from Release builds on real devices. "Stock" is React Native 0.89.0-rc.0 without
Loom. Each scenario runs once per build; startup is the median of several cold starts with the
builds alternated. Differences of a millisecond or two, or a few percent of CPU, are within
noise. The current harness is `apps/loom-bench-app/bench` (`run.js`, both platforms; its README lists the
flags). Snapshot results below are from it.

**How to read them.**

- _Per update_: wall time of one React update in a burst of 300, from `setState` to the next
  update starting. A value at or below the display's frame time (16.7 ms at 60 Hz, 8.3 ms at
  120 Hz) means updates keep up with the display.
- _CPU_: CPU time per thread over the scenario. With JavaScript on the main thread, main-thread
  CPU includes JavaScript; compare it with stock's main + JS threads.
- _Dropped frames / jank_: frames that missed their vsync. On Android, frames drawn on time but
  presented a vsync late (buffer stuffing) are not counted as dropped.
- _Startup_: cold starts only, in milliseconds from the process's creation. See
  [How startup is measured](#how-startup-is-measured).

## Low-end Android

Infinix X6516: Unisoc SC9863A (8 × Cortex-A55), 1.9 GB RAM, 32-bit (armeabi-v7a), Android 12,
60 Hz. Installed the way a store installs apps (baseline profile and ahead-of-time compilation).
This phone's speed drifts 15-20% with temperature, so builds are always alternated.

|                                                        | Stock          | Loom, JS on its own thread | Loom, JS on the main thread |
| ------------------------------------------------------ | -------------- | -------------------------- | --------------------------- |
| Startup: time to initial display                       | 511 ms         | **481 ms**                 | **478 ms**                  |
| Startup: first content                                 | 724 ms         | **509 ms** (-30%)          | 586 ms (-19%)               |
| Startup: memory (PSS)                                  | **42.8 MB**    | 44.9 MB                    | 43.9 MB                     |
| 300-cell re-render, per update                         | 209.5 ms       | **66.9 ms** (3.1x faster)  | 125.7 ms (1.7x)             |
| 300-cell re-render, total CPU                          | 81.2 s         | **44.6 s** (-45%)          | 47.9 s (-41%)               |
| One cell of 300 changes, per update                    | 38.4 ms        | **17.1 ms**                | 33.2 ms                     |
| 1000-cell transition, time to land                     | 408 ms         | **208 ms**                 | 301 ms                      |
| 1000-cell heavy update, time to land                   | 603 ms         | **190 ms** (3.2x faster)   | 478 ms                      |
| Scrolling: time per new-rows update                    | 102 ms         | **55 ms**                  | 264 ms                      |
| Scrolling: jank                                        | 6.4%           | **3.1%**                   | 11.1%                       |
| Scrolling with busy JavaScript: jank                   | 8.2%           | **0.3%**                   | 12.4%                       |
| Scrolling: memory (PSS)                                | 106.6 MB       | 77.8 MB                    | **71.7 MB**                 |
| Scrolling: native heap                                 | 57.1 MB        | 22.6 MB                    | **22.5 MB**                 |
| Tap latency, median / p90                              | 29.5 / 35.1 ms | 28.0 / 35.2 ms             | **22.5 / 29.0 ms**          |
| Tap latency with busy JavaScript, median / p90         | 34.5 / 46.1 ms | **27 / 33.1 ms**           | 28 / 29.4 ms                |
| Native animation: main-thread CPU                      | 4.23 s         | 4.05 s                     | **4.02 s**                  |
| Native animation with busy JavaScript: main-thread CPU | 4.25 s         | **4.02 s**                 | 5.14 s                      |
| JS-driven animation: jank                              | **0%**         | 0.4%                       | 93%                         |
| JS-driven animation with busy JavaScript: jank         | 15.1%          | **0.2%**                   | 90.9%                       |
| JS-driven animation: total CPU                         | 15.5 s         | 18.8 s                     | **9.5 s** (-39%)            |

Memory over a mount, scroll and unmount cycle, from the same run:

|                                                       | Stock       | Loom, JS on its own thread | Loom, JS on the main thread |
| ----------------------------------------------------- | ----------- | -------------------------- | --------------------------- |
| Idle baseline                                         | **36.3 MB** | 37.8 MB                    | 37.6 MB                     |
| Peak                                                  | 171 MB      | **101 MB**                 | 111 MB                      |
| After 300 commits                                     | 112 MB      | **97 MB**                  | 104 MB                      |
| Still held after unmount and settle                   | +73.6 MB    | **+54.1 MB**               | +62.0 MB                    |
| Native heap still held after unmount                  | +29.1 MB    | **+13.7 MB**               | +15.7 MB                    |
| Three mount/unmount cycles, memory at the end of each | crashed     | 88.7, 72.7, 68.4 MB        | 87.2, 70.8, 71.3 MB         |
| 1500 views, three cycles, heap at the end of each     | crashed     | 78.6, 78.7, 78.7 MB        | 78.6, 78.7, 78.7 MB         |
| 1500 views x3, after a JavaScript GC                  | crashed     | 71.5, 71.6, 71.5 MB        | 71.5, 71.6, 71.5 MB         |

Neither Loom build grows after the first cycle. Stock React Native crashed in both repeated
mount/unmount scenarios, every time it ran them (3 of 3 and 1 of 1): `addViewAt` failed to insert a
view at an index one past the parent's child count
(`IndexOutOfBoundsException` in `ViewGroup.addView`, from `SurfaceMountingManager.addViewAt`, with
view clipping on large lists). Loom completes both.

All numbers are from one run per scenario, with the three builds measured back to back; startup
is the median of 3 cold starts. The phone's speed drifts 15-20% with temperature, so compare
columns of the same run, not numbers across tables. The 1000-cell cases drop frames on every build
(100% jank); time to land is what separates them.

On a phone this slow, JavaScript on the main thread competes with scrolling for the only thread
that draws, and it costs the most when JavaScript animates: 93% of frames are janky with
JS-driven animation, against 0.4% with JavaScript on its own thread. JavaScript on its own thread
keeps scrolling and animation smooth and is the fastest for large updates. With JavaScript on the
main thread, taps are answered soonest because a touch reaches JavaScript without crossing
threads. With JavaScript on its own thread, the first frame already contains React content.

### Animation frame cost

60 views, each animating `opacity` and `translateX` without a pause, on the same phone. The figure is
the median main-thread time spent on animation per frame (Android's `framestats` animation phase).
JavaScript was on its own thread. Builds were alternated A B A B.

| Driver                                             | Stock   | Loom        |
| -------------------------------------------------- | ------- | ----------- |
| C++ driver through `loom::Runtime::updateAnimatedFrame` | n/a     | **1.95 ms** |
| `Animated`, native driver                          | 7.98 ms | **2.67 ms** |
| Reanimated (`withTiming`)                          | 31.0 ms | **7.94 ms** |

The C++ driver is the example library's `animate()` ([Supporting Loom](/guide/compatibility/supporting-loom)).
React Native without Loom has no animation backend for it to use, so it has no stock figure.
Reanimated's figure includes its own worklets, which cost the same on both.

## Older flagship Android

Sony SO-01M (Xperia 5): Snapdragon 855 (8 cores), 6 GB RAM, arm64-v8a, Android 11, 60 Hz (the
active display mode; the panel allows up to 120). Each scenario ran once, with the three builds
measured back to back; startup is the median of 3 cold starts.

|                                                        | Stock          | Loom, JS on its own thread | Loom, JS on the main thread |
| ------------------------------------------------------ | -------------- | -------------------------- | --------------------------- |
| Startup: time to initial display                       | 152 ms         | 146 ms                     | **141 ms**                  |
| Startup: first content                                 | 203 ms         | **155 ms** (-24%)          | 171 ms (-16%)               |
| Startup: memory (PSS)                                  | 85.6 MB        | **84.9 MB**                | **84.9 MB**                 |
| 300-cell re-render, per update                         | 63.3 ms        | **17.1 ms** (3.7x faster)  | 35.2 ms (1.8x)              |
| 300-cell re-render, total CPU                          | 22.0 s         | **8.2 s** (-63%)           | 11.4 s (-48%)               |
| 300-cell re-render, main-thread CPU                    | 6.9 s          | **2.6 s**                  | 7.1 s                       |
| One cell of 300 changes, per update                    | 16.8 ms        | **16.7 ms**                | **16.7 ms**                 |
| 1000-cell transition, time to land                     | 99.3 ms        | **35.4 ms** (2.8x faster)  | 49.0 ms                     |
| 1000-cell heavy update, time to land                   | 96.6 ms        | **30.3 ms** (3.2x faster)  | 52.3 ms                     |
| Scrolling: time per new-rows update                    | 26.9 ms        | **13.1 ms**                | 36.1 ms                     |
| Scrolling: jank                                        | **0%**         | **0%**                     | **0%**                      |
| Scrolling with busy JavaScript: jank                   | 0.1%           | **0.1%**                   | 7.1%                        |
| Scrolling: memory (PSS)                                | 201.1 MB       | 147.6 MB                   | **145.4 MB**                |
| Scrolling: native heap                                 | 110.4 MB       | 34.0 MB                    | **33.9 MB**                 |
| Tap latency, median / p90                              | 32.5 / 37.2 ms | 20 / 27.0 ms               | **15.5 / 24.1 ms**          |
| Tap latency with busy JavaScript, median / p90         | 36.5 / 50.0 ms | **20.5 / 27.1 ms**         | 23.5 / 33.2 ms              |
| Native animation: main-thread CPU                      | 1.63 s         | 1.33 s                     | **1.28 s**                  |
| Native animation with busy JavaScript: main-thread CPU | 1.24 s         | **0.93 s**                 | 2.90 s                      |
| JS-driven animation: jank                              | 5.1%           | **0%**                     | 5.4%                        |
| JS-driven animation with busy JavaScript: jank         | 40%            | **0%**                     | 34.8%                       |
| JS-driven animation: total CPU                         | 12.8 s         | 6.0 s                      | **5.1 s**                   |

Memory over a mount, scroll and unmount cycle:

|                                                       | Stock                  | Loom, JS on its own thread | Loom, JS on the main thread |
| ----------------------------------------------------- | ---------------------- | -------------------------- | --------------------------- |
| Idle baseline                                         | 41.4 MB                | **41.0 MB**                | **40.9 MB**                 |
| Peak                                                  | 229.1 MB               | **121.4 MB**               | 129.5 MB                    |
| After 300 commits                                     | 159.0 MB               | **113.1 MB**               | 117.0 MB                    |
| Still held after unmount and settle                   | +116.1 MB              | **+69.6 MB**               | +76.9 MB                    |
| Native heap still held after unmount                  | +39.5 MB               | **+16.3 MB**               | +16.9 MB                    |
| Three mount/unmount cycles, memory at the end of each | 161.4, 163.7, 160.5 MB | 116.4, 98.7, 103.6 MB      | 116.2, 102.7, 101.9 MB      |
| 1500 views, three cycles, heap at the end of each     | 22.8, 23.0, 22.9 MB    | **13.1, 13.1, 13.1 MB**    | **13.1, 13.1, 13.1 MB**     |
| 1500 rows, three cycles, heap at the end of each      | 136.0, 136.6, 136.6 MB | **95.5, 95.8, 95.6 MB**    | 95.4, 95.8, 95.6 MB         |

No build grows after the first cycle, and none crashed on this phone (stock React Native did crash
on the Infinix above).

The one-cell update is one 60 Hz frame on every build, so that row measures the display, not the
renderer. Tap latency is mostly the display too: a 60 Hz frame lasts 16.7 ms, and the last stage
of a tap (the wait for the next frame) takes 7-13 ms on every build. The 1000-cell cases drop
frames on every build; Loom lands the update 2-3x sooner but reports more janky frames (for the
heavy update 87.8% and 86.8% against 32.1% for stock), so compare time to land there, not jank.
JavaScript on the main thread costs the most when JavaScript is busy: scrolling jank 7.1%, native
animation CPU 2.90 s against 1.24 s on stock.

## High-end Android

OnePlus 9 (LE2115): Snapdragon 888, arm64-v8a, Android 14, 120 Hz. Store-like install. Startup is
the median of 5 rounds.

|                                                  | Stock          | Loom, JS on its own thread | Loom, JS on the main thread |
| ------------------------------------------------ | -------------- | -------------------------- | --------------------------- |
| Startup: time to initial display                 | 236 ms         | 229 ms                     | **211 ms**                  |
| Startup: first content                           | 208 ms         | **185 ms** (-11%)          | 199 ms                      |
| 300-cell re-render, per update                   | 40.0 ms        | **15.1 ms** (2.6x faster)  | 21.1 ms                     |
| 300-cell re-render, total CPU                    | 15.9 s         | 8.6 s                      | **7.8 s** (-51%)            |
| One cell of 300 changes, per update              | 10.7 ms        | 8.8 ms                     | **8.4 ms**                  |
| 1000-cell update, time to land                   | 93.1 ms        | **29.3 ms** (3.2x faster)  | 40.8 ms                     |
| 1000-cell transition, time to land               | 92.2 ms        | **29.9 ms**                | 40.3 ms                     |
| Scrolling: time per new-rows update              | 21.8 ms        | **10.5 ms**                | 14.1 ms                     |
| Scrolling: jank                                  | 0.4%           | **0.2%**                   | 2.8%                        |
| Scrolling with busy JavaScript: jank             | 1.3%           | **0.2%**                   | 28.8%                       |
| Scrolling: memory (PSS)                          | 199 MB         | **148 MB**                 | 150 MB                      |
| Tap latency, median / p90                        | 18 / 20 ms     | 21 / 26 ms                 | **15.5 / 19 ms**            |
| Tap latency with busy JavaScript, median / p90   | 20.5 / 37.1 ms | 18 / 25 ms                 | **11 / 14.1 ms**            |
| Native animation with busy JavaScript, p90 frame | **8 ms**       | **8 ms**                   | 18 ms                       |
| JS-driven animation, total CPU                   | 16.4 s         | 12.0 s                     | **9.9 s** (-40%)            |

At 120 Hz a frame lasts 8.3 ms, so with JavaScript on the main thread any JavaScript task longer
than that costs a frame. JavaScript on its own thread keeps every scenario at or above stock's
frame rate. JavaScript on the main thread answers taps fastest, because a touch reaches
JavaScript without crossing threads.

## iOS

Scrolling is driven from JavaScript; tap latency is not measured on iOS (devices cannot be tapped
remotely).

### iPhone XS Max

A12, 60 Hz. Startup is the median of 5 cold launches.

|                                                                    | Stock              | Loom, JS on its own thread | Loom, JS on the main thread |
| ------------------------------------------------------------------ | ------------------ | -------------------------- | --------------------------- |
| Startup: first screen mounted                                      | 104.1 ms           | **101.2 ms**               | 101.3 ms                    |
| Startup: first screen's `useEffect` (react-native-performance TTI) | 94.3 ms            | 86.7 ms                    | **84.7 ms**                 |
| 300-cell re-render, per update                                     | **16.8 ms**        | **16.7 ms**                | 19.4 ms                     |
| 300 cells with new text, per update                                | 34.1 ms            | **16.8 ms** (2x faster)    | 17.1 ms                     |
| 300 cells with new text: main-thread CPU                           | 9.7 s (+ 9.8 s JS) | **2.2 s** (+ 1.9 s JS)     | 3.8 s (JS included)         |
| 300 cells with new text: total CPU                                 | 20.1 s             | 10.1 s                     | **8.8 s** (-56%)            |
| 300 cells resizing their text, per update                          | 37.6 ms            | **16.8 ms**                | 42.8 ms                     |
| 1000-cell update, time to land                                     | 80.0 ms            | **62.2 ms**                | 64.7 ms                     |
| 1000-cell update, jank                                             | 7.5%               | **4.4%**                   | 13.3%                       |
| 1000-cell transition, time to land                                 | 83.6 ms            | 65.3 ms                    | **64.7 ms**                 |
| JS-driven animation, total CPU                                     | 5.4 s              | 3.1 s                      | **3.0 s** (-45%)            |
| JS-driven animation with busy JavaScript, total CPU                | 7.1 s              | 2.6 s                      | **2.6 s** (-64%)            |
| Native animation with busy JavaScript, 90th percentile frame       | 16.7 ms            | **16.7 ms**                | 20.7 ms                     |
| Scrolling, jank                                                    | 0.2%               | **0%**                     | 4.5%                        |

### iPhone 15 Pro Max

A17 Pro, ProMotion. The test app does not opt in to frame rates above 60 Hz
(`CADisableMinimumFrameDurationOnPhone`), so it draws at 60 Hz; frame percentiles are given
instead of jank. Startup is the median of 6 cold launches per build, each Loom build alternated
with stock.

|                                                                    | Stock              | Loom, JS on its own thread | Loom, JS on the main thread |
| ------------------------------------------------------------------ | ------------------ | -------------------------- | --------------------------- |
| Startup: first screen mounted                                      | 100.8 ms           | **97.6 ms**                | 104.9 ms                    |
| Startup: first screen on the display                               | 111.0 ms           | **97.7 ms**                | 105.1 ms                    |
| Startup: first screen's `useEffect` (react-native-performance TTI) | 90.8 ms            | **84.2 ms**                | 91.0 ms                     |
| 300-cell re-render, total CPU                                      | 6.2 s              | 5.7 s                      | **3.5 s** (-44%)            |
| 300 cells with new text, main-thread CPU                           | 3.7 s (+ 4.2 s JS) | **1.8 s** (+ 1.3 s JS)     | 2.7 s (JS included)         |
| 300 cells resizing their text, per update                          | 18.8 ms            | **16.7 ms**                | 16.8 ms                     |
| 300 cells resizing their text, total CPU                           | 11.2 s             | 7.4 s                      | **4.8 s** (-57%)            |
| 1000-cell update, time to land                                     | 60.6 ms            | **41.6 ms**                | **41.6 ms**                 |
| 1000-cell transition, time to land                                 | 60.6 ms            | 43.7 ms                    | **42.4 ms**                 |
| JS-driven animation with busy JavaScript, total CPU                | 4.6 s              | **2.2 s** (-52%)           | 2.3 s                       |
| Native animation with busy JavaScript, 90th percentile frame       | **16.7 ms**        | **16.7 ms**                | 20.3 ms                     |
| Scrolling with busy JavaScript, 90th percentile frame              | 16.8 ms            | **16.7 ms**                | 19.8 ms                     |

### What affects the iOS numbers

- Paragraph text is drawn on a background queue whenever it changes inside a box of the same
  size, so the main thread spends far less time on text; see
  [Asynchronous text on iOS](/guide/rendering/async-text). Text that changes size is drawn on the main
  thread, which is why resizing text costs more frames with JavaScript on the main thread.
- A commit that creates many views (a first screen, a navigation) sends their creates and props
  to the main thread as soon as the worker knows them. The main thread builds the views while
  the worker lays them out, and the commit's own batch only inserts and positions them.
- A commit that creates many paragraphs runs Yoga once with estimated text sizes, measures the
  text for the constraints that pass asked for on several cores, then lays out for real.
- Views with the same solid border share one stretchable border image instead of drawing one
  each.

With JavaScript on its own thread, Loom matches or beats stock everywhere. With JavaScript on the
main thread, JavaScript, view updates and text that changes size share one thread, so large
updates cost more frames.

## Loom state (signals) against React state

The same visible change written once per frame for 150 frames, by React state (`useState`) and by Loom
state (`useLoomSignal`, bound by the renderer, and with `{native: true}`). CPU is measured natively
around the writes: JavaScript thread, UI thread and all threads. The idle row is the same loop without
writes, so it is the floor. One run per cell, not a median.

Device: Sony SO-01M (Android 11, arm64-v8a), Loom JS renderer, commit `b431c2b` with local changes,
2026-11-25. Results: [`signals-cost-sony-so01m-2026-11-26-run2.jsonl`](https://github.com/streetwriters/Loom/blob/main/apps/loom-bench-app/bench/results/signals-cost-sony-so01m-2026-11-26-run2.jsonl).

| Case (150 writes) | Arm | JS thread | UI thread | All threads |
| ----------------- | --- | --------- | --------- | ----------- |
| One `Text` | idle floor | 63 ms | 90 ms | 231 ms |
| One `Text` | React state | 645 ms | **267 ms** | 1409 ms |
| One `Text` | Loom state | 263 ms | 272 ms | **1017 ms** |
| One `Text` | Loom state, `native: true` | **136 ms** | 283 ms | 1129 ms |
| A counter beside 50 host siblings | React state | 1430 ms | **281 ms** | 2253 ms |
| A counter beside 50 host siblings | Loom state | 319 ms | 330 ms | **1294 ms** |
| A counter beside 50 host siblings | Loom state, `native: true` | **142 ms** | 320 ms | 1383 ms |

JavaScript thread time drops by more than half for a single text and by about four times when the
counter sits beside siblings React would re-render. UI thread time is about the same or somewhat higher
with Loom state (2% to 17% in this run).

Reproduce:

```sh
node apps/loom-bench-app/bench/run.js --platform android --device <adb serial> \
  --variants loom-js --suites signals-cost
node apps/loom-bench-app/bench/signals-cost.js <result file>.jsonl --md
```

## LoomList against other lists

The same scripted scroll over four screens, in LoomList, Legend List, FlashList and FlatList: a feed (1,000 posts of
mixed heights), a chat (300 messages, starting at the end), a 3-column grid and a 2-column masonry (300 cells each;
FlashList is the only other list with those layouts). Every list in a scenario renders the same screen: the same
data, rows (a `Pressable`), status line and press handler, and no scroll handler. Each list gets only the props its
own API needs (an estimated size, the initial index).

Frames drawn counts the frames rendered during the same scroll, so more is smoother. Janky frames missed their
deadline; p95 and p99 are frame times. Both cover the whole scroll. UI thread per frame is the mean over the last 120
frames. Two runs per cell, the arm order reversed in the second; the tables show their mean.

Device: Infinix X6516 (Android, armeabi-v7a, 60 Hz), release builds with the Loom JS renderer and folding, React
Native 0.89.0-rc.4, 2026-12-01. Results:
[`loomlist-infinix-js-2026-12-01.md`](https://github.com/streetwriters/Loom/blob/main/apps/loom-bench-app/bench/results/loomlist-infinix-js-2026-12-01.md)
and
[`loomlist-infinix-on-2026-12-01.md`](https://github.com/streetwriters/Loom/blob/main/apps/loom-bench-app/bench/results/loomlist-infinix-on-2026-12-01.md).

### JavaScript on its own thread

| Scenario | List | Frames drawn | Janky frames | p95 | p99 | UI thread per frame |
| -------- | ---- | ------------ | ------------ | --- | --- | ------------------- |
| Feed | LoomList | 267.5 | **22.5** | 30 ms | 37 ms | **6.4 ms** |
| Feed | Legend List | 251 | 43 | 36 ms | 61 ms | 8.0 ms |
| Feed | FlashList | 282 | 242.5 | 36 ms | 40 ms | 6.8 ms |
| Feed | FlatList | 258.5 | 39.5 | 35 ms | 47 ms | 8.2 ms |
| Chat | LoomList | 259 | **17** | 30.5 ms | 52.5 ms | **6.5 ms** |
| Chat | Legend List | 236 | 83.5 | 47 ms | 69 ms | 10.5 ms |
| Chat | FlashList | 295 | 60.5 | 33 ms | 38 ms | 7.4 ms |
| Chat | FlatList | 168.5 | 50 | 46 ms | 55 ms | 14.8 ms |
| Grid | LoomList | 253.5 | 16 | 30 ms | 51.5 ms | 7.1 ms |
| Grid | FlashList | 268 | **5** | 25 ms | 36 ms | 6.9 ms |
| Masonry | LoomList | 258 | **20** | 32 ms | 44 ms | 7.1 ms |
| Masonry | FlashList | 290 | 231 | 36 ms | 38 ms | 6.9 ms |

### JavaScript on the main thread

| Scenario | List | Frames drawn | Janky frames | p95 | p99 | UI thread per frame |
| -------- | ---- | ------------ | ------------ | --- | --- | ------------------- |
| Feed | LoomList | 227 | 55 | 43 ms | 55 ms | **9.5 ms** |
| Feed | Legend List | 95 | 53 | 125 ms | 250 ms | 31.2 ms |
| Feed | FlashList | 101 | 65.5 | 109 ms | 133 ms | 29.3 ms |
| Feed | FlatList | **238** | **42.5** | 38 ms | 75 ms | 9.8 ms |
| Chat | LoomList | **217.5** | 61 | 46 ms | 59 ms | **11.6 ms** |
| Chat | Legend List | 74 | 49 | 150 ms | 175 ms | 38.9 ms |
| Chat | FlashList | 86 | 65 | 150 ms | 175 ms | 36.7 ms |
| Chat | FlatList | 163 | **44.5** | 46.5 ms | 105 ms | 15.2 ms |
| Grid | LoomList | **221.5** | 62 | 47 ms | 61 ms | **10.2 ms** |
| Grid | FlashList | 90 | **57** | 133.5 ms | 150 ms | 33.3 ms |
| Masonry | LoomList | **218** | 67 | 47 ms | 59 ms | **12.8 ms** |
| Masonry | FlashList | 103.5 | **57** | 125 ms | 150 ms | 30.5 ms |

With JavaScript on the main thread, Legend List and FlashList draw fewer than half the frames, so their janky
count is low only because few frames were drawn at all. FlatList's chat starts at the top and scrolls to the end
after mounting. LoomList's stale-frame check, run on its own check screens over the same scrolls, found no row drawn
at a stale position or with stale content; it saw blank area of about 0.003% of the screen per frame with JavaScript
on its own thread, and less with it on the main thread.

## Snapshots: first launch

First-screen snapshots ([Snapshots](/guide/startup/)) replay the last captured screen from native
code before JavaScript has loaded. This compares launches with `snapshot` off and on, on the same
build. Each cell is one cold launch, in milliseconds from the process's creation; off and on were
alternated, 3 runs each. These are the two devices measured, not a general figure.

**First content visible** is the later of two native marks: the first frame with the screen's
content drawn (_content appeared_) and the native splash being hidden (_splash hidden_), since the
user sees content only once nothing covers it. With snapshots on, the content appears at the
replayed frame and the splash hides in the same frame; with snapshots off, the splash hides after
JavaScript has rendered the screen.

| Device and mode                                                 | Snapshots off    | Snapshots on     | Difference          |
| --------------------------------------------------------------- | ---------------- | ---------------- | ------------------- |
| iPhone, first content visible                                   | 441, 451, 454 ms | 241, 239, 226 ms | about 210 ms sooner |
| Sony SO-01M, with LoomShell (shell mode), first content visible | about 470-500 ms | 241, 261, 269 ms |                     |

On the Sony without LoomShell (a plain snapshot), the first frame came at about 309 ms with the
current default prune, down from 333 ms before it was tightened. The default prune keeps one screen of content plus two rows past the fold of a cut list
(`debug.loom.prune_margin`, `debug.loom.prune_min_rows`; see
[Snapshot tuning](/reference/configuration#snapshot-tuning)).

**Screen interactive is later with snapshots on.** The screen's own setup (effects, data, the rows'
`useEffect`) runs after the replayed first frame instead of before it. Measured on the same
launches, _screen interactive_ came later by about 45 ms on the iPhone and about 90 ms on the Sony.
A snapshot makes the screen visible sooner; it does not make the app ready sooner.

Marks come from the native bench probe (`BenchProbe.mm`, `BenchProbe.kt`): `splash_hidden`,
`screen_interactive` and the first drawn frame, all taken on the thread that owns the views (see
[Use native marks, not JavaScript ones](#use-native-marks-not-javascript-ones)). Launches are cold,
Release builds installed as a store installs them.

## How startup is measured

Following [Measure TTI](https://github.com/callstackincubator/agent-skills/blob/main/skills/react-native-best-practices/references/native-measure-tti.md):
cold starts only (prewarmed and background launches are dropped), milliseconds from the
process's creation. The iOS harness records each step: pre-main done, `didFinishLaunching`,
bundle evaluated, React Native's content-appeared notification, the first screen's `useEffect`
(react-native-performance's `screenInteractive`), the end of the main-thread mount of the first
screen, and the Core Animation commit that contains it.

_Mounted_ is the startup number to compare. The `useEffect` mark is taken when React commits,
which is before layout with Loom (its worker lays out afterwards) but after layout with stock
React Native, so it flatters Loom. The commit that reaches the display is either right after the
mount or one frame later, depending on where the mount ends relative to the display's refresh,
which adds up to one frame of noise to single launches.

On Android, _first content_ is the first frame drawn with React content (a pre-draw listener),
and _time to initial display_ is what `am start -W` reports. On Android, the early view creation
described above applies as well; parallel text measurement is off by default there
(`adb shell setprop debug.loom.paralleltext 1` turns it on).

### Use native marks, not JavaScript ones

Compare renderers with two marks taken natively, on the thread that owns the views:

- **Mounted:** the last startup mount batch has been applied to the native views.
- **Displayed:** the first frame drawn after that batch (the Core Animation commit on iOS, the
  next drawn frame on Android and desktop hosts).

A JavaScript timestamp, whether from `useEffect`, `requestAnimationFrame` or a
`performance.now()` in a component, measures when React finished, not when the user can see the
screen. With stock React Native, layout runs during React's commit, so the gap between that
timestamp and the mount is small. With Loom, React's commit hands the tree to the worker, which
lays it out afterwards, and the UI thread then applies the batch. The JavaScript mark therefore
fires before Loom has done its layout and mount work, and it can fire tens of milliseconds early.
On a desktop host (react-native-gpui, 5k-cell grid, JavaScript on its own thread), a JavaScript
first-frame mark made Loom's first frame look 27% earlier than it was. A JavaScript mark is still
useful for comparing two Loom builds, but not for comparing Loom with stock React Native.

When you port the harness to a new host, put the _mounted_ mark at the end of the host's
`applyBatch` for the startup surface's last startup batch, and the _displayed_ mark in the
host's frame-presented callback that follows it.
