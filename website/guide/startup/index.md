---
aside: false
---

# First-screen snapshots

::: warning Experimental
First-screen snapshots are experimental and under development. Their behavior, APIs and stored format can change between releases. Use them with care: a snapshot is a copy of what was on screen, saved on the device. Keep private data out of it by marking such screens `sensitive`, wrapping private parts in [LoomShell](/guide/startup/loomshell), and calling `clearAll()` on logout ([Privacy](/guide/startup/privacy)).
:::

A snapshot is a saved copy of your app's first screen. On a cold launch Loom builds that screen
natively and shows it before your JavaScript bundle has run. When React renders, it adopts the views
already on screen instead of creating new ones, and the app carries on as if it had drawn them
itself. Read this section if the launch screen is the one your users wait on.

::: tip Think of a stage set
Before the actors arrive, the stagehands have already built the set exactly as it looked at the
end of the last show, so the audience sees the room the moment the curtain goes up. When the
actors walk on (React), they don't rebuild the furniture. They take their places in it, and change
whatever is different tonight.
:::

First-screen snapshots ship as `@react-native-loom/startup`; install it next to `react-native-loom` (`npm install @react-native-loom/startup`), then run `npx loom materialize`.

Snapshots are off by default, and need the [Loom JS renderer](/guide/rendering/js-renderer). With the
setting off, nothing in the snapshot path runs.

## What the user sees

- **First launch**, or the first after a miss: a normal launch. Loom records the screen while it
  renders, and your `capture` call saves it.
- **Every later cold launch**: the saved screen appears as soon as the native side is up, while the
  bundle is still loading. Then React hydrates it: views are adopted, handlers attach, and anything
  that changed since the capture is updated in place.
- **Touches** on the screen before React has adopted it: a tap runs once React has the screen, if it
  ended no more than 3 seconds earlier. A drag, a long press or a pointer event is dropped. Other
  events a replayed view sends before adoption (layout, safe-area insets, scroll) are kept and delivered when it is
  adopted.

The replayed screen shows what was on screen last time: the same text and images. React replaces
whatever differs. To show placeholders instead of last session's data, use
[LoomShell](/guide/startup/loomshell).

Snapshots move the moment the screen is visible, not the moment it can be used.

## In code

Turn the `snapshot` setting on ([Setup](/guide/startup/setup)), then save the launch screen once
it shows its content:

```tsx
import {LoomSnapshot} from 'react-native-loom';

function Home() {
  const {data, loading} = useFeed();
  useEffect(() => {
    if (!loading) {
      LoomSnapshot.capture('home');   // a no-op on a launch that was replayed
    }
  }, [loading]);
  return loading ? <Spinner /> : <Feed posts={data} />;
}
```

That's all most screens need. The next cold launch draws `Home` from the snapshot before your
bundle runs, and React adopts it when it renders.

## How a launch works

<LoomDiagram name="snapshotflow" />

1. Native looks for a snapshot of the launch screen. The device's own saved file is used first, then
   a [bundled](/guide/startup/bundled) one shipped with the build.
2. If one matches, native builds the screen from it and shows it. No JavaScript is involved.
3. The bundle loads in parallel. When React renders, each view it would create is matched against the
   replayed one. A match is adopted: the same native view now belongs to React.
4. A part that does not match (a different view type or different text) is rendered by React, so the
   user always ends on the correct screen.

If nothing matches the launch, it is a normal launch with no delay.

<LoomDiagram name="snapshotenv" />

## The section

| Page                                                      | Read it to                                                           |
| --------------------------------------------------------- | -------------------------------------------------------------------- |
| [Setup](/guide/startup/setup)                           | Turn snapshots on, call `capture`, name the launch                   |
| [LoomShell](/guide/startup/loomshell)                   | Show placeholders for data instead of last session's content         |
| [Bundled snapshots](/guide/startup/bundled)             | Cover the first launch after an install or update                    |
| [Misses and mismatches](/guide/startup/misses)          | Understand why a launch was normal, and keep the first render stable |
| [Privacy and the lifecycle API](/guide/startup/privacy) | Handle logout, variants and sensitive screens                        |
| [Splash screens](/guide/startup/splash)                 | Hide a native splash; animated splashes and presets                 |
| [Debugging](/guide/startup/debugging)                   | Read the panel and the trace                                         |

## What a snapshot covers

- Only a cold start's first surface replays. A warm start, a second surface or a dev reload is a
  normal launch.
- A replayed launch does not capture. `capture` saves again only after a miss.
- The snapshot is pruned: a long list keeps the window plus one window of margin and at least two
  rows past the fold. Pruning never cuts between a paragraph's text runs: a `Text` past the fold is
  kept whole or dropped whole. React adds the rest after hydration.
- A native prop that holds something JSON cannot carry (a native object such as an image handle, a
  shared value, an object containing functions) is left out of the capture. The replayed view starts
  without that prop and hydration writes it when React adopts the view. Event handlers never reach
  native, so they are not affected.
- A native component that keeps state outside its props shows its initial state until React adopts
  it.

## Related

- [How snapshots work](/architecture/snapshots) (for contributors)
- [Configuration](/reference/configuration#snapshot)
- [CLI](/reference/cli)
