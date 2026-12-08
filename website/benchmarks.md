# Benchmarks

Stock React Native (Fabric) against Loom on one low-end Android phone, in the same benchmark app: cold
launch into every screen, a real-photo feed, scrolling long lists, text updates through `useState`, and animation.
Numbers are medians, with the lowest and highest run in brackets. iOS results and memory are
added as they are measured.

## What was measured

- **Device.** Infinix X6516 (Unisoc SC9863A, 2 GB RAM, Android 12 Go), 32-bit build (`armeabi-v7a`).
- **Builds.** Release builds from the main branch, installed the way a store installs them: baseline
  profile, then `speed-profile` ahead-of-time compilation. The runner checks this before every run and
  stops when a build is not compiled that way. Both builds run the same app code and the same libraries.
  Where a list is compared across builds, Legend List runs on both; LoomList is measured as its own row.
- **Loom configuration.** JavaScript on a background thread, the Loom JS renderer and view folding. First-screen
  snapshots are off, so launch numbers are plain cold launches.
- **The launch measure.** Time from the start of a cold launch to the first committed frame of the screen,
  taken from native marks. Every launch is a fresh process.
- **Order.** Each build is launched once uncounted to fill its caches, then 3 times per screen (5 for the
  feed), with the two builds alternating launch by launch so heat does not favour one build. The network
  profile was the same for both.
- **Raw results.** `infinix-x6516-tti-nosnap-2026-12-08.jsonl`, `infinix-x6516-showcase-tti-speedprofile-2026-12-08.jsonl`,
  `infinix-x6516-lists3-2026-12-08.jsonl`, `infinix-x6516-glyphs-speedprofile-2026-12-08.txt` and `infinix-x6516-balls-2026-12-08.jsonl`, produced by
  `apps/loom-bench-app/bench/run.js` (see its README). Anyone with the same phone can rerun them.

## Cold launch

Across the 20 screens the average median is **1765 ms with Loom against 2678 ms on stock**: Loom is 34% faster on average. A result counts as faster only when the launch ranges of the two builds do not overlap; by that rule Loom is faster on 20 of 20 screens.

| Screen | Stock | Loom | Loom is faster by |
| --- | --- | --- | --- |
| calendar | 2573 ms (2544-2580) | 1502 ms (1497-1515) | 1.7× |
| settings | 3145 ms (3138-3191) | 1836 ms (1801-1837) | 1.7× |
| sheets | 2341 ms (2224-2406) | 1402 ms (1393-1407) | 1.7× |
| search | 2418 ms (2321-2453) | 1453 ms (1440-1507) | 1.7× |
| feed-detail | 2525 ms (2492-2528) | 1524 ms (1510-1537) | 1.7× |
| home | 2662 ms (2569-2668) | 1646 ms (1489-1739) | 1.6× |
| home-legend | 2262 ms (2246-2324) | 1419 ms (1402-1444) | 1.6× |
| notes | 2737 ms (2591-2752) | 1744 ms (1683-1747) | 1.6× |
| shop | 2860 ms (2819-2879) | 1834 ms (1828-1862) | 1.6× |
| reader | 3477 ms (3428-3500) | 2231 ms (2226-2294) | 1.6× |
| media | 2720 ms (2716-2732) | 1747 ms (1744-1750) | 1.6× |
| product | 2480 ms (2477-2518) | 1622 ms (1614-1632) | 1.5× |
| editor | 2500 ms (2484-2504) | 1637 ms (1615-1643) | 1.5× |
| stress-mount | 2047 ms (2032-2085) | 1342 ms (1339-1360) | 1.5× |
| dashboard | 2404 ms (2321-2431) | 1654 ms (1611-1679) | 1.5× |
| chat-thread | 2380 ms (2355-2395) | 1644 ms (1638-1691) | 1.4× |
| onboarding | 2342 ms (2308-2348) | 1625 ms (1616-1662) | 1.4× |
| chats | 2652 ms (2642-2668) | 1865 ms (1860-1873) | 1.4× |
| profile | 2989 ms (2926-2997) | 2106 ms (2101-2191) | 1.4× |
| map | 4046 ms (3996-4049) | 3463 ms (3455-3558) | 1.2× |

## Feed with real photos

A social feed with real photos and avatars (Legend List on both builds, 600 posts restored from the app's local cache). Cold launch to the first committed frame, 5 launches per build: **2245 ms on stock against 1415 ms with Loom**, 37% faster (stock 2242-2276, Loom 1400-1427). The two ranges do not overlap.

## Scrolling

Flings through long, image-heavy lists on three setups: Legend List on stock React Native, Legend List on Loom, and LoomList on Loom. A normal fling is the runner's default swipe; fast flings are a quarter-second swipe over 70% of the screen, repeated. The frame rate and CPU are read from outside by the bench's native probe: CPU per frame is the CPU time of every thread of the app divided by the frames drawn. The blank area is how much of the list was empty, on average over the frames. 3 runs per setup; the range is in brackets.

| List | Step | Build | Frames per second | CPU per frame | Frames over 32 ms | Average blank area |
| --- | --- | --- | --- | --- | --- | --- |
| Feed | Normal fling | Legend List, stock | 57 | 30 ms | 40 (28-42) | 0% |
| Feed | Normal fling | Legend List, Loom | 57 | 25 ms | 1 (1-1) | 0% |
| Feed | Normal fling | LoomList, Loom | 56 | 22 ms | 1 (1-1) | 0% |
| Feed | Fast flings | Legend List, stock | 55 | 33 ms | 254 (237-269) | 60% |
| Feed | Fast flings | Legend List, Loom | 57 | 29 ms | 3 (1-74) | 26% |
| Feed | Fast flings | LoomList, Loom | 55 | 24 ms | 41 (40-57) | 0% |
| Chat | Normal fling | Legend List, stock | 58 | 33 ms | 28 (6-32) | 6% |
| Chat | Normal fling | Legend List, Loom | 57 | 29 ms | 1 (1-1) | 6% |
| Chat | Normal fling | LoomList, Loom | 56 | 23 ms | 1 (1-2) | 0% |
| Chat | Fast flings | Legend List, stock | 57 | 33 ms | 270 (96-274) | 59% |
| Chat | Fast flings | Legend List, Loom | 56 | 28 ms | 3 (1-130) | 69% |
| Chat | Fast flings | LoomList, Loom | 55 | 26 ms | 0 (0-0) | 0% |

Scrolling is capped at the display's refresh rate, so the frame rate is about the same for all three. The differences are in CPU per frame, in frames that took longer than 32 ms, and in blank rows: LoomList left no blank area in any step, while Legend List left a large share of the list blank during fast flings, more on stock than on Loom in the feed.

## Text updates with useState

A screen of about 1,200 absolutely positioned text cells. Every frame, 240 of them are rewritten through each cell's own `useState`, in a 6 s window after warm-up. It is plain React Native code and runs unchanged on both builds. This is a stress test, and neither build reaches 60 frames a second on this phone.

| Build | Frames drawn in the window | Frames per second | JavaScript thread busy |
| --- | --- | --- | --- |
| Stock | 30 (30-31) | 5.0 | 6.0 s |
| Loom | 91 (90-93) | 15.3 | 5.0 s |

Loom draws 3.0× as many frames, with 5 runs per build and no overlap between the ranges.
## Animation

300 small circles bouncing inside a box, each with its own animated style, once with Reanimated (a worklet per circle, driven by one frame callback) and once with React Native's own `Animated` and the native driver. The screen draws nothing else: the frame rate and CPU are read from outside by the bench's native probe over a 10 s window, after 3 s of warm-up. 3 runs per build; the range is in brackets. CPU per frame is the CPU time of every thread of the app divided by the frames drawn.

| Library | Build | Frames per second | CPU per frame, all threads | Main thread per frame | JS thread per frame |
| --- | --- | --- | --- | --- | --- |
| Reanimated | Stock | 6.6 (6.5-6.6) | 213 ms (211-214) | 146 ms | 32.3 ms |
| Reanimated | Loom | 29.9 (29.9-29.9) | 49 ms (49-49) | 30 ms | 2.7 ms |
| Animated | Stock | 6.2 (5.9-6.2) | 295 ms (295-308) | 156 ms | 81.5 ms |
| Animated | Loom | 60.0 (60.0-60.0) | 27 ms (27-27) | 9 ms | 3.8 ms |

With Reanimated, Loom draws 4.5× the frames of stock on 77% less CPU per frame. With `Animated`, Loom draws 9.7× the frames on 91% less CPU per frame. Stock cannot keep up with 300 animated circles on this phone: both libraries stay near 6 frames a second.

## Invalid launches

A launch that crashes, hangs or times out is recorded and left out of the medians, not hidden. None was
invalid in these runs.
