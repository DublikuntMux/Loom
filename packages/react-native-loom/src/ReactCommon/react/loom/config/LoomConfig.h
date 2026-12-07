/*
 * Loom build configuration, for libraries.
 *
 * This header ships with Loom only; stock React Native has no such file. A library detects Loom with
 *
 *   #if __has_include(<react/renderer/LoomConfig.h>)
 *   #include <react/renderer/LoomConfig.h>
 *   #endif
 *   #if defined(LOOM_RENDERER) && LOOM_RENDERER
 *     // talk to Loom
 *   #else
 *     // Fabric
 *   #endif
 *
 * It is the same in prebuilt and from-source builds (Android prefab and iOS headers both carry it).
 * A from-source build with loom.renderer=false defines LOOM_RENDERER as 0 before this header, and keeps it.
 */

#pragma once

#ifndef LOOM_RENDERER
#define LOOM_RENDERER 1
#endif

/**
 * Version of the public Loom API for libraries (<react/loom/Loom.h>). It changes only when Loom's own
 * API changes, never because of the React Native version: each Loom release supports exactly one React
 * Native minor, which packaging enforces. An addition raises it and keeps the minimum below (libraries
 * built against an older version keep working); an incompatible change raises the minimum too. A
 * library checks `LOOM_API_VERSION >= n` at compile time for what it uses; `Runtime::from` checks the
 * minimum at run time, so a library compiled against an API this Loom no longer provides gets nullopt
 * (and a log) instead of undefined behaviour.
 *
 *   1: first API.
 *   2: `Runtime` is per React instance; reads are explicit (`latest()` never blocks, `synced()` waits
 *      for the caller's commits); `updateNativeProps` takes the SurfaceId; `surfaceOf(Tag)`.
 *   3: typed props (`loom::Props`, Loom's own form, with no conversion on any lane): `updateProps`,
 *      `updateAnimatedProps` and `updateNativeProps` take them, `updateAnimatedFrame` writes a whole
 *      frame in one call, `Reads::typedProps` returns them,
 *      `setInitialMeasuredSizeTyped` hands them to the provider. `updateAnimatedProps(AnimatedPropBag)`
 *      converts the bag directly (layout props included) instead of through `folly::dynamic`.
 *   4: native values for libraries: `loom::Source` (a library publishes numbers that JavaScript binds to props, and
 *      that other native code reads; it can `settle` a channel as a spring, hear when it is wanted with `onDemand`, and
 *      `observe` it), `loom::SourceKind` (a kind of per-view source, like a scroll offset or a pan, with attach and
 *      detach hooks), `loom::Expression` (a versioned expression a library evaluates, observes or reads the inputs of,
 *      on any thread) and `loom::Binding` (binds a view's props to expressions natively).
 */
#define LOOM_API_VERSION 4
/** The oldest library API version this Loom still serves through `Runtime::from`. */
#define LOOM_API_MIN_SUPPORTED_VERSION 2
