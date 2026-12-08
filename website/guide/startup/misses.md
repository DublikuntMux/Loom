---
aside: false
---

# Misses and mismatches

::: warning Experimental
First-screen snapshots are experimental and under development. Their behavior, APIs and stored format can change between releases. Use them with care: a snapshot is a copy of what was on screen, saved on the device. Keep private data out of it by marking such screens `sensitive`, wrapping private parts in [LoomShell](/guide/startup/loomshell), and calling `clearAll()` on logout ([Privacy](/guide/startup/privacy)).
:::

A launch can fall back to a normal one, and a replayed screen can differ from React's first render.
Read this page to see why that happens and how to keep your first render stable.

## Misses

A launch with no usable snapshot is a normal launch, with no delay. That happens when:

- there is no file for the launch key;
- the file has been captured only once: a snapshot is replayed after a second normal launch of the
  same environment captured the same tree, so a first render that changes between launches never
  replays;
- the environment changed (app version or build, OS version, color scheme, variant, locale, font
  scale or window size). An OS update is a miss, not a mismatch: the next launch captures again;
- the file is older than `maxAgeMs`;
- the file cannot be read;
- the route is disabled;
- snapshots are off.

Stale files are deleted. The next `capture` on a normal launch saves a fresh one.

## Mismatches

A mismatch is a place where React's first render does not fit the replayed tree: a different view
type, or different text in the same place. React renders that part itself, so the user still gets
the correct screen.

A prop that differs is not a mismatch. The view is adopted and the new props are written to it.

A snapshot that mismatched is never replayed again: its file is deleted at once, and the next
launch captures a new one. Two mismatches in
a row for one environment delete that snapshot and turn it off until the app
version or build changes. A successful hydration resets the count. Other environments and routes
keep their snapshots.

A bundled file is turned off for the current build after one mismatch. See
[Bundled snapshots](/guide/startup/bundled#after-a-bundled-launch).

## Keeping the first render stable

Common causes of a mismatch:

- a first render that depends on time (`5m ago`) or a random value;
- local data that changed since the capture;
- a first render that reads cached data on one launch and shows a spinner on the next;
- a JavaScript splash drawn on the replayed launch (see [Splash screens](/guide/startup/splash)).

Keep such values out of the first render, or put them inside a
[LoomShell](/guide/startup/loomshell) region, where React does not match the content.

A relative time is different on every launch, so it never matches the capture:

```tsx
// Mismatches: the text was "5m ago" when captured and is "2h ago" now
function Stamp({at}: {at: number}) {
  return <Text>{formatAgo(Date.now() - at)}</Text>;
}
```

The same goes for a spinner on one launch and cached data on the next. Put such content in a
shell: the snapshot stores placeholders for it, and React fills the region when it's ready:

```tsx
<LoomShell id="feed" ready={!loading} style={{flex: 1}}>
  <FlatList data={posts} renderItem={renderPost} />
</LoomShell>
```

A development build warns when a route is disabled after mismatches. Find which node differed in
the [trace](/guide/startup/debugging).
