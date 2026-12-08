---
aside: false
---

# LoomShell

::: warning Experimental
First-screen snapshots are experimental and under development. Their behavior, APIs and stored format can change between releases. Use them with care: a snapshot is a copy of what was on screen, saved on the device. Keep private data out of it by marking such screens `sensitive`, wrapping private parts in [LoomShell](/guide/startup/loomshell), and calling `clearAll()` on logout ([Privacy](/guide/startup/privacy)).
:::

`<LoomShell>` marks part of a screen to be stored in a [snapshot](/guide/startup/) as
placeholders instead of as it was drawn. On a replayed launch the region shows rounded bars where
text was and color boxes where images or other content were, and the real content takes its place
when React has it. Use it for the part of a screen that is data: a message list, a feed, a notes
list.

The header, tabs and input bar around it stay real views, replayed exactly and adopted by React as
usual.

```jsx
import {LoomShell} from 'react-native-loom';

<LoomShell id="messages" ready={!loading} style={{flex: 1}}>
  <FlatList data={messages} renderItem={renderMessage} />
</LoomShell>;
```

Here is what the first frame of a replayed launch looks like, plain and with a shell around the
list:

```text
 Plain snapshot                      With <LoomShell> around the list
┌───────────────────────────┐        ┌───────────────────────────┐
│ Inbox                  ✎  │        │ Inbox                  ✎  │   ← real views in both
├───────────────────────────┤        ├───────────────────────────┤
│ (●) Ann                   │        │ ( ) ━━━━━━                │
│     Lunch on Friday?      │        │     ━━━━━━━━━━━━━         │   ← bars where text was,
│ (●) Bo                    │        │ ( ) ━━━━                  │     boxes where images were
│     The build is green    │        │     ━━━━━━━━━━━           │
├───────────────────────────┤        ├───────────────────────────┤
│ [ Write a message…      ] │        │ [ Write a message…      ] │
└───────────────────────────┘        └───────────────────────────┘
  last session's messages               no message ever touches disk
```

::: tip Think of a restaurant before opening
A plain snapshot sets each table exactly as the last guest left it. A shell sets out clean plates
and cutlery in the same places: the room looks ready, and nobody sees the last guest's dinner. The
food (your data) arrives when the kitchen (React) has it.
:::

## Props

`LoomShell` renders a single `View`. Its `id` and `color` never reach native views, but they are part
of the hydration comparison, so a capture and the launch that hydrates it agree.

### `id`

A label for the region. Default `"shell"`.

### `ready`

While `false`, the children are not mounted and the placeholders stay on screen. Default `true`.

### `color`

The placeholder color. Default light `rgba(0,0,0,0.08)`, dark `rgba(255,255,255,0.14)`.

### Other props

Passed to the `View` the shell renders (`style`, `testID`, ...).

## Shell or plain snapshot

|                         | Plain snapshot                                                                | LoomShell region                                                         |
| ----------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| First frame shows       | Last session's content                                                        | Placeholders, laid out where the content was                             |
| Content on disk         | Yes                                                                           | Never: text, image URIs and accessibility labels are replaced at capture |
| Stale content can flash | Yes, until React renders the new data                                         | No: the region never held content                                        |
| Mismatch inside it      | Possible (text that changed)                                                  | Not applicable: React does not match the region                          |
| Extra commits           | None                                                                          | One (the reveal)                                                         |
| Good for                | Screens that look the same for everyone: welcome, login, onboarding, settings | Data: feeds, inboxes, lists, anything per account                        |

A shell has less to create and no text to lay out at replay. The trade is visible: the user sees
placeholders first and the content arrives a moment later. Pick a shell where the data changes
between launches, where the content is private, or where showing old data would be wrong. Pick a
plain snapshot where the last screen is what the user wants to see again.

Most screens mix both: wrap the data part in `LoomShell` and leave the rest plain.

## What happens on a replayed launch

1. **Capture.** When the screen is saved, native walks the region and replaces everything inside it
   with placeholders. The region's text, image URIs and accessibility labels are never written to
   disk.
2. **Replay.** The region shows its placeholders in the first replayed frame, laid out where the
   content was. Placeholders do not take touches.
3. **Hydration.** React adopts the shell's own `View`. `LoomShell` mounts nothing inside it yet,
   because React would treat unclaimed replayed children as a mismatch. A layout effect then
   re-renders it, and the real children mount. The commit that mounts them also removes the
   placeholders, which dissolve over 120 ms instead of vanishing: the platform keeps a picture of the
   placeholders and fades it out over the new content. Reduced motion turns the fade off.
4. If `ready` is `false` at that point, nothing is mounted and the placeholders stay until it becomes
   `true`. The swap happens in the commit where it does.

A shell region therefore costs two commits on a replayed launch: the adopt and the reveal.

Off a replay (no snapshot, a miss, snapshots off) `LoomShell` is a `View` that renders its children
when `ready` is `true` and nothing when it is `false`. There are no placeholders and nothing is
deferred. There is no fallback prop: with `ready={false}` and no replay the region is empty.

## Where the placeholders sit

Placeholders come from the live tree and its computed layout at capture time, as one flat layer of
absolutely positioned boxes at their captured frames, clipped to the region. A region is a few dozen
simple views whatever the screen's structure.

A runtime snapshot is replayed only when the window size matches the capture (within 1 dp), so
placeholders are never stretched. A [bundled snapshot](/guide/startup/bundled) matches any width,
so a bundled shell's placeholders sit at the captured frames.

| Live node                                            | Becomes                                                                                                                                                                                               |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Text paragraph                                       | One to six bars: the paragraph's height divided by its line slot. Each bar is `0.7` of the font size tall (at least 4) and fully rounded. When there is more than one, the last is 60 percent as wide |
| Image, text input, or a component Loom does not know | A box of the captured frame in the shell color. `borderRadius` is kept, so a round avatar stays round                                                                                                 |
| `View`, scroll content, safe-area view               | Nothing of its own unless it paints (a background or a border), in which case a box with that paint. Its children are visited                                                                         |

Only paint is copied from a live node (background, border, opacity, transform). Not drawn: nodes with
`display: none`, nodes with zero opacity, nodes that start below the window, and a node fully covered
by a later opaque box (the actions behind a swipeable row). The font scale is applied to the bar
sizes.

## Limits

- Placeholders are static while they show. There is no shimmer. They fade out when the content arrives.
- The color is one value per region. There is no per-element color.
