# LoomList, Legend List, FlashList and FlatList on the Infinix X6516: JavaScript on its own thread (`js` variant, com.loombenchapp.js)

Release build, armeabi-v7a, React Native 0.89.0-rc.4, Loom 0.89.0-rc.4 with the Loom JS renderer and folding, 2026-12-01.
Every list in a scenario renders the same screen: the same data, rows (a `Pressable`), status line and press handler,
with no scroll handler. Two runs per cell, the arm order reversed in the second. Frames, percentiles, janky (missed
deadline) and slow-UI counts are gfxinfo's summary over the whole scripted scroll; UI ms/frame is the mean over the last
120 frames (framestats). The check rows are LoomList's stale-frame probe on its own check screens.

    ARCH=armeabi-v7a bench/build.sh js on
    adb shell setprop debug.loom.js_renderer loom; adb shell setprop debug.loom.js_fold 1
    node bench/loomlist-bench.js --device <serial> --pkg com.loombenchapp.js --scenarios feed,chat --rounds 2
    node bench/loomlist-bench.js --device <serial> --pkg com.loombenchapp.js --scenarios grid,masonry --rounds 2

| scenario/arm | runs | first window ms | frames | p50 ms | p95 ms | p99 ms | janky | slow UI | UI ms/frame | PSS KB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| feed/loom | 2 | 1401.5 | 267.5 | 20 | 30 | 37 | 22.5 | 15 | 6.39 | 106279 |
| feed/legend | 2 | 1192 | 251 | 20 | 36 | 61 | 43 | 22.5 | 8.02 | 107446 |
| feed/flash | 2 | 1497 | 282 | 31 | 36 | 40 | 242.5 | 54.5 | 6.84 | 106410 |
| feed/flat | 2 | 1339.5 | 258.5 | 21 | 35 | 47 | 39.5 | 34 | 8.15 | 114184.5 |
| chat/loom | 2 | 1292 | 259 | 20.5 | 30.5 | 52.5 | 17 | 14.5 | 6.54 | 108317.5 |
| chat/legend | 2 | 1349 | 236 | 24 | 47 | 69 | 83.5 | 51 | 10.5 | 110498.5 |
| chat/flash | 2 | 1624.5 | 295 | 20.5 | 33 | 38 | 60.5 | 22 | 7.35 | 109141 |
| chat/flat | 2 | - | 168.5 | 23 | 46 | 55 | 50 | 39.5 | 14.81 | 118792.5 |
| feed/loom-check | 1 | 1387 | 240 | - | - | - | - | pos 0 / stale 0 | blank 8613 px·frames | - |
| chat/loom-check | 1 | 1377 | 240 | - | - | - | - | pos 0 / stale 0 | blank 9794 px·frames | - |
| grid/loom | 2 | 1374.5 | 253.5 | 20 | 30 | 51.5 | 16 | 12.5 | 7.06 | 108282.5 |
| grid/flash | 2 | 1512.5 | 268 | 20 | 25 | 36 | 5 | 4 | 6.9 | 109806.5 |
| masonry/loom | 2 | 1363 | 258 | 20.5 | 32 | 44 | 20 | 17 | 7.13 | 107220 |
| masonry/flash | 2 | 1799 | 290 | 30.5 | 36 | 38 | 231 | 49.5 | 6.85 | 108067 |
