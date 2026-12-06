# Paint and warp

`paint` draws a view's shapes and `warp` bends the view and its children, both from numbers that can be
native values. This page covers how a draw list becomes pixels on each platform and how the warp
effects, `warp.curl` included, are made. The props are documented in [Drawing with paint](/guide/motion/paint)
and [Warping views](/guide/motion/warp).

```text
 JavaScript (once)             C++ (any thread)                  UI thread (every frame)
 ─────────────────             ────────────────                  ───────────────────────
 paint(build) ─► program ──►   LoomPaint compiles it    ──►      view asks for its frame
 warp.curl({...}) ─► kind+args LoomSources evaluates the           │  float array, same on both platforms
                               native values it reads              ▼
                                                              Android: hardware canvas
                                                              iOS: Metal
```

## The program and the frame

JavaScript runs `paint(build)` and sends the draw list as data. `LoomPaint` (`LoomPaint.h`) compiles it
once, then evaluates it into a flat float frame: a header, then one op per shape (`kRRect`, `kCircle`,
`kPath`, `kText`, group `kPush` and `kPop`, and so on) with its style. Numbers and colors that read a native
value are evaluated when the frame is pulled, so a view with a moving shape asks for a new frame each
display frame and a view with none asks once. Both platforms rasterize the same frame, so a number or a
color cannot differ between them. A view without a program costs nothing.

A group's translate, scale, rotate and origin, and its `rotateX` and `rotateY` tilt, are folded in C++
into one 2×3 matrix, so the platforms only ever see a flat transform. The tilt is therefore an
orthographic projection with no perspective. Hit testing for `onPress` uses the same matrices.

### Static runs

The header names the longest run of ops in each section that read no native value. They are the same in
every frame of the program, so a platform can draw them once and replay them while the other ops move.
Android records the run into a `RenderNode`, draws it as a texture at the view's on-screen scale, and
shares it between views that draw the same program at the same size. iOS draws a program with no moving
shapes once into an image that every such view shows.

## Android

`LoomPaintLayer` pulls the frame and draws the section behind the children, then the section in front.
Frames come from C++ through `LoomPaintHost`, which also runs the frame loop (one Choreographer
callback while any paint animates), reports root touches to the views that read touch values, and
exports images off the UI thread. Views that are off screen are skipped by the loop.

The five view classes that can paint (`ReactViewGroup`, `PreparedLayoutTextView`, `ReactScrollView`,
`ReactHorizontalScrollView`, `ReactEditText`) share one `LoomPaintState` for their paint and warp.

## iOS

`RCTLoomPaintHost` gives each painted view a layer behind its children and one in front, and draws the
frame into them with `RCTLoomPaintRenderer` through Metal. A warped view also gets a Metal layer that
shows the warped result. The renderer is shared, and its images are held up to a memory limit and released on a memory
warning.

## Warp

A `warp` is a kind number and eight arguments, sent to the platform as `[kind, args..., width, height]`.
The kinds are ripple, wave, pinch, swirl, shift, pixelate and curl.

- **iOS.** The view and its paint are drawn to textures (the texture is redrawn only when the view's
  content changes) and one fragment shader, `warpFragment`, reads them and writes the warped pixels. A
  warp that animates over still content costs one shader pass per frame.
- **Android 13 and later.** The effect is an AGSL runtime shader applied to the view's render effect, so
  it reads the view live.
- **`warp.curl` on every Android version.** AGSL is not needed: see below.

### The curl

The curl maps the view onto a cylinder. Along the peel direction, a point at distance `s` past the fold
rolls round a cylinder of radius `r` (`x = fold + r·sin(s/r)`, height `r·(1 − cos(s/r))`) until half a
turn, then continues flat back over the held part, face down. The back is lit and shadowed, and what
lies beneath shows where the view has left.

- **iOS** inverts the mapping per pixel in the fragment shader (`curlMap`, `curlLit`) and samples a
  shadow from the same texture. The output is larger than the view by a margin on each side, so the
  turned-over part can leave the box.
- **Android** (`LoomCurl`) draws the view once into a bitmap in "sheet space", rotated so the peel
  direction is +x and capped at about 1.6 million pixels. The bitmap is bent with `drawBitmapMesh`: one
  row and up to 240 columns, drawn in three groups in painter's order (the flat part, the roll's front,
  the roll's back and the flap). Per-column lighting is an overlay of vertex colors, masked by the
  bitmap's alpha, and the shadow is a few offset, tinted passes of the silhouette. The bitmap is drawn
  again only when the view's content changes, which the view classes report from `invalidate()` and
  `onDescendantInvalidated()`; moving the fold only rebuilds the mesh.
- **A curl that holds still** is recorded into a `RenderNode` once the fold has stopped moving for a
  moment and drawn as a texture, so a list of curled views scrolls like a list of flat ones. While the
  fold moves it is drawn directly, because recording every frame costs more than it saves.

Touches are not mapped through the bend: they land where the view is laid out.

Code: `react/renderer/loom/core/LoomPaint.h`, `LoomPaint.cpp`; `src/Libraries/Renderer/loom/LoomPaint.js`;
on Android `views/view/paint/` (`LoomPaintLayer`, `LoomPaintState`, `LoomPaintRenderer`, `LoomWarpEffect`,
`LoomCurl`) and `fabric/LoomPaintHost.kt`; on iOS `React/Fabric/Paint/`.

## Built at build time

The `paint` feature of the Babel plugin (`babel/paint.js`) runs Loom's own paint code in Node while the app is
being compiled. It loads the package's `LoomPaint.js` with a small module loader, with colors processed the
way React Native does for the platform Metro is building, so what comes out is byte for byte what the same
call would make on the device.

It works on the code before any other transform runs, in a pass at the start of the program. For each
`paint(...)` call:

1. If everything it reads is fixed (literals, `w` and `h`, Loom's drawing functions, `clock`, `Math`,
   constants at the top of the file or in the component whose values are such expressions and that nothing
   changes, and helper functions whose own bodies read only such things), the call is run by the compiler. The
   program it makes is plain data, shipped as a literal (or as a JSON string when it is large, which Hermes
   parses natively) and handed to `paintProgram` or `paintConst` in the block runtime.
2. Otherwise each shape call inside the build function that is fixed is built the same way, with its brands
   (`paintItem`, `paintAbove` and so on) recorded as `$b` and put back by `paintConst`, and the build function
   keeps running for the rest.
3. A call that reads only constants the compiler cannot evaluate is hoisted into a module-level slot and built
   on first use.

Anything the compiler cannot evaluate, or that throws while it tries, stays as written. Built data carries
`ENCODING`, a number in `LoomPaint.js` that changes whenever the program format does; a drawing built for
another number is refused at run time instead of being misread. `warp.xxx(...)` calls with fixed numbers are
built the same way.
