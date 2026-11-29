---
aside: false
---

# LoomShell

`<LoomShell>` marks part of a screen to be stored in a [snapshot](/guide/snapshots) as
**placeholders** instead of as it was drawn. On a replayed launch the region shows rounded bars where
text was and color boxes where images or other content were, and the real content takes its place
when React has it.

Use it for the part of a screen that is data: a message list, a feed, a notes list. The header,
tabs and input bar around it stay real views, replayed exactly and adopted by React as usual.

```jsx
import {LoomShell} from 'react-native/Libraries/Loom';

<LoomShell id="messages" ready={!loading} style={{flex: 1}}>
  <FlatList data={messages} renderItem={renderMessage} />
</LoomShell>
```

## Props

| Prop | Default | Effect |
|---|---|---|
| `id` | `"shell"` | A label for the region |
| `ready` | `true` | While `false`, the children are not mounted and the placeholders stay on screen |
| `color` | light `rgba(0,0,0,0.08)`, dark `rgba(255,255,255,0.14)` | The placeholder color |
| anything else | | Passed to the `View` the shell renders (`style`, `testID`, ...) |

`LoomShell` renders a single `View`. Its `id` and `color` are JavaScript-only props: they never
reach native views, but they are part of the hydration comparison, so a capture and the launch
that hydrates it agree.

## What the user sees

1. Capture. When the screen is saved, native walks the region and replaces everything inside it with
   placeholders. **The region's text, image URIs and accessibility labels are never written to
   disk.**
2. Replay. The region shows its placeholders in the first replayed frame, laid out where the
   content was.
3. Hydration. React adopts the shell's own `View`, and `LoomShell` mounts nothing inside it yet,
   because React would treat unclaimed replayed children as a mismatch. A layout effect then
   re-renders it, and the real children mount. The commit that mounts them also removes the
   placeholders.
4. If `ready` is `false` at that point, nothing is mounted and the placeholders stay until it
   becomes `true`; the swap happens in the commit where it does.

So a shell region always costs two commits on a replayed launch: the adopt and the reveal.

Off a replay (no snapshot, a miss, snapshots off) `LoomShell` is a `View` that renders its children
when `ready` is `true`, and nothing when it is `false`. There are no placeholders and nothing is
deferred. There is no fallback prop: with `ready={false}` and no replay the region is empty.

## How placeholders are made

The placeholders come from the live tree and its computed layout at capture time, as one flat layer
of absolutely positioned boxes at their captured frames, clipped to the region. They are not a copy
of the real structure.

| Live node | Becomes |
|---|---|
| Text paragraph | One to six bars: the paragraph's height divided by its line slot, each `0.7` of the font size tall (at least 4), fully rounded; when there is more than one, the last is 60 percent as wide |
| Image, text input, or a component Loom does not know | A box of the captured frame, in the shell color; `borderRadius` is kept, so a round avatar stays round |
| `View`, scroll content, safe-area view | Nothing of its own unless it paints (a background or a border), in which case a box with that paint; its children are visited |

Only paint is copied from a live node (background, border, opacity, transform). Not drawn:
nodes with `display: none`, nodes with zero opacity, nodes that start below the window, and a
node fully covered by a later opaque box (the actions behind a swipeable row). Placeholders do not
take touches. Font scale is applied to the bar sizes.

A region is therefore a few dozen simple views whatever the screen's structure.

## Shell or plain snapshot

|  | Plain snapshot | `LoomShell` region |
|---|---|---|
| What the user sees first | The last launch's content, exactly | The screen's chrome, and bars and boxes where the data was |
| Stored on disk | Text and image URIs | Frames and colors only |
| Stale content can flash | Yes, until React renders the new data | No: the region never held content |
| Hydration mismatch inside it | Possible (text that changed) | Not applicable: React does not match the region |
| Nodes on the Sony benchmark | 830 (690 with the current prune) | 403 |
| Replay compute on the Sony | about 77-93 ms | about 47-51 ms |
| First content visible, Sony | first replayed frame 309-346 ms | 241, 261, 269 ms |
| Extra commits | None | One (the reveal) |

Sony SO-01M, benchmark app, cold launches, alternating off/on, three runs each. The two first-content
rows are not the same measurement: the shell figure is the later of content in the window and the
splash gone. Treat them as indications.

The shell is faster because there is less to create and no text to lay out at replay. The
trade is visible: the user sees placeholders first and the content arrives a moment later. Pick
a shell where the data changes between launches, where the content is private, or where showing
old data would be wrong. Pick a plain snapshot where the last screen is what the user wants to
see again.

You can use both on one screen: everything outside the region is a plain snapshot.

## Limits

- A snapshot taken from a screen containing a node that cannot be written as JSON is refused as a
  whole, even if that node is inside a shell. See
  [What cannot be snapshotted](/guide/snapshots#what-cannot-be-snapshotted).
- Placeholders are static. There is no shimmer.
- The color is one value per region. There is no per-element color.
- Layout is the capture's: if the window differs the snapshot is a miss (the environment includes
  the window size), so placeholders are never stretched.

## Related

- [How snapshots work](/architecture/snapshots)
- [Configuration](/reference/configuration)
