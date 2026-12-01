# LoomList, Legend List, FlashList and FlatList on the Infinix X6516: JavaScript on the main thread (`on` variant, com.loombenchapp.on)

Release build, armeabi-v7a, React Native 0.89.0-rc.4, Loom 0.89.0-rc.4 with the Loom JS renderer and folding, 2026-12-01.
Every list in a scenario renders the same screen: the same data, rows (a `Pressable`), status line and press handler,
with no scroll handler. Two runs per cell, the arm order reversed in the second. Frames, percentiles, janky (missed
deadline) and slow-UI counts are gfxinfo's summary over the whole scripted scroll; UI ms/frame is the mean over the last
120 frames (framestats). The check rows are LoomList's stale-frame probe on its own check screens.

    ARCH=armeabi-v7a bench/build.sh js on
    adb shell setprop debug.loom.js_renderer loom; adb shell setprop debug.loom.js_fold 1
    node bench/loomlist-bench.js --device <serial> --pkg com.loombenchapp.on --scenarios feed,chat --rounds 2
    node bench/loomlist-bench.js --device <serial> --pkg com.loombenchapp.on --scenarios grid,masonry --rounds 2

| scenario/arm | runs | first window ms | frames | p50 ms | p95 ms | p99 ms | janky | slow UI | UI ms/frame | PSS KB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| feed/loom | 2 | 1760 | 227 | 22 | 43 | 55 | 55 | 37.5 | 9.45 | 100306 |
| feed/legend | 2 | 1217 | 95 | 30 | 125 | 250 | 53 | 44.5 | 31.18 | 96377.5 |
| feed/flash | 2 | 1795 | 101 | 44 | 109 | 133 | 65.5 | 54 | 29.32 | 96176 |
| feed/flat | 2 | 1657.5 | 238 | 21.5 | 38 | 75 | 42.5 | 38 | 9.79 | 107318.5 |
| chat/loom | 2 | 1605 | 217.5 | 24 | 46 | 59 | 61 | 53 | 11.58 | 101687.5 |
| chat/legend | 2 | 1798.5 | 74 | 46.5 | 150 | 175 | 49 | 36.5 | 38.88 | 99066.5 |
| chat/flash | 2 | 1953.5 | 86 | 53 | 150 | 175 | 65 | 52 | 36.67 | 99642.5 |
| chat/flat | 2 | - | 163 | 22.5 | 46.5 | 105 | 44.5 | 23.5 | 15.21 | 110507.5 |
| feed/loom-check | 1 | 1719 | 90 | - | - | - | - | pos 0 / stale 0 | blank 221 px·frames | - |
| chat/loom-check | 1 | 1780 | 180 | - | - | - | - | pos 0 / stale 0 | blank 138 px·frames | - |
| grid/loom | 2 | 1741.5 | 221.5 | 22 | 47 | 61 | 62 | 55.5 | 10.2 | 102658 |
| grid/flash | 2 | 1845 | 90 | 39 | 133.5 | 150 | 57 | 45.5 | 33.28 | 98547 |
| masonry/loom | 2 | 1729.5 | 218 | 24 | 47 | 59 | 67 | 58.5 | 12.82 | 101285.5 |
| masonry/flash | 2 | 2164.5 | 103.5 | 25.5 | 125 | 150 | 57 | 47.5 | 30.5 | 96899.5 |
