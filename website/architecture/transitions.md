# Transitions

Three features animate in native code without JavaScript per frame: the `transition` style,
`<ViewTransition>`, and a Text's `color` under `transition`. All three hook in where a commit's mount
batch meets the platform, and run on one display link.

## The `transition` style

`LoomTransitions::processBatch` sees every mount batch before the platform applies it. For each view
whose props carry `transition`, and each key that animates (`opacity`, `backgroundColor`,
`borderRadius`, `borderColor`, `transform`, the layout frame):

1. It writes the value **on screen** into the batch, instead of the committed one. The frame mounts
   showing no jump.
2. It starts an animation from that value to the committed one, with the timing the style gives.

The display link then writes each frame on the UI thread: paint through the host's direct props
(`applyPaint`), frames as an animation-frame batch (`applyBatch`). Because the start value is read from
the screen, an animation interrupted by a new commit continues from where it is.

### Neighbours follow

When an animating view's frame changes, the views its size pushes move too. Views without `transition`
whose frame changes in the same batch, and that are siblings of the animating view or of one of its
ancestors, follow it with its timing, from their frame on screen. That is what lets `height: 'auto'`
open an accordion while the content below slides down with it.

A surface that never sends `transition` pays one key lookup per batch.

## Text color

A paragraph's `color` is a text attribute, not a view prop, so it can't be animated as paint.
`LoomRenderer::patchProps` asks `LoomTransitions::textColor` first. When the color changes under
`transition`, it commits the color on screen now, and each following frame writes the next color through
`applyText`, which sets the text node's props natively (a relayout of that text only).

## `<ViewTransition>`

React names the host views at a transition's boundaries before the commit (old) and after it (new).
`LoomViewTransitions` takes those names, and the platform works around the batch on the UI thread:

1. **Before the batch mounts**, it snapshots the old named views and records their frames.
2. **After it mounts**, it animates: a name on both sides moves from the old frame to the new one (a
   shared element), a new name fades in, an old name fades out.

Each entry carries its class's timing: duration, delay and a cubic-bezier, resolved in JavaScript from
`registerViewTransitionClass` (250 ms `'ease'` without one). iOS animates with Core Animation and a
backwards-filled begin time for the delay; Android receives the timings as one array, six values per
entry. While no transition is waiting for its batch, a batch pays one relaxed load.

## One display link

`LoomFrameMonitor`'s display link drives the frame monitor and `transition` animations. The platform
runs it only while something is subscribed, and calls `tick` on the UI thread each frame.

## Turning it off

`Loom.transitions = false`, or the system's reduce motion setting, applies every transition at once.

Code: `react/renderer/loom/binding/LoomTransitions.h`, `react/renderer/loom/core/LoomViewTransitions.h`,
`src/Libraries/Renderer/loom/LoomViewTransitionClasses.js`.
