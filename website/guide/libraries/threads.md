---
aside: false
---

# Threads

Loom runs JavaScript, commits and the UI on different threads (or JavaScript on the main thread with `loom.js=main`).
Each part of the API says where it may be called and where its callbacks run.

<LoomDiagram name="libthreads" />

- **JS thread:** `Renderer::from(jsi::Runtime&)`.
- **Any thread:** `latest()` reads, `updateProps`, `updateAnimatedProps`, `updateAnimatedFrame`,
  `updateNativeProps`, subscriptions. `updateAnimatedFrame` sends paint straight to the views only on
  the UI thread (an animation backend callback runs there); from another thread each write takes the
  animation lane.
- **The JS thread, or any thread but the UI thread:** `synced()` reads (they wait for the worker;
  the UI thread never waits for it, except with `loom.js=main`, where it is the JS thread).
- **UI thread:** `onFrameApplied` and `beforeNextFrame` callbacks.
- **Commit thread** (the JS thread, or the Loom worker when it runs): `onLayoutCommitted` callbacks.
  Do not touch views there; hop to the UI thread.
- With `loom.js=main` the JS thread is the UI thread. The rules above still hold and callbacks may
  simply run on the same thread. Do not assume they differ.
