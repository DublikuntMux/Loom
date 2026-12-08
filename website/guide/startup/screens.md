---
title: Screens that open at once
---

# Screens that open at once

::: warning Experimental
First-screen snapshots are experimental and under development. Their behavior, APIs and stored format can change between releases. Use them with care: a snapshot is a copy of what was on screen, saved on the device. Keep private data out of it by marking such screens `sensitive`, wrapping private parts in [LoomShell](/guide/startup/loomshell), and calling `clearAll()` on logout ([Privacy](/guide/startup/privacy)).
:::

A launch snapshot covers the first screen. `<LoomScreenSnapshot>` does the same for any screen the
user opens later, with any navigator:

```tsx
import {LoomScreenSnapshot} from 'react-native-loom';

function ProfileScreen() {
  return (
    <LoomScreenSnapshot id="profile" style={{flex: 1}}>
      <Profile />
    </LoomScreenSnapshot>
  );
}
```

- On a visit with a stored snapshot, the screen's first commit is one view, and native fills it with
  the screen as it looked last time, laid out again for this window. The children render in a
  transition and replace it when they commit.
- About a second after the children settle, the screen is captured again for the next visit.
- Nothing is hydrated: the snapshot is a picture made of native views. Taps on it are dropped until
  the real screen replaces it.
- The same rules as launch snapshots apply: a different app version, build, scheme, locale, font
  scale, window size or variant is a miss, snapshots expire, and `LoomSnapshot.clearAll()` deletes
  them. `sensitive` never stores the screen.
- It helps screens whose first render is slow. A screen that already renders in a frame or two gains
  little.

## Before the first visit

A snapshot is stored after a visit, so the first visit renders as usual. To open screens at once even
the first time, render them before they are shown.

### In a navigator

Navigators built on react-native-screens (React Navigation's native stack, Expo Router) can mount a route
before it is pushed: React Navigation's `navigation.preload(name, params)` renders the route inside a native
`<Screen>` that is not presented yet. The route's `<LoomScreenSnapshot id>` captures it there, with its real
params, navigation hooks and providers, so this is the way to prerender a route:

```tsx
function Home({navigation}) {
  useEffect(() => {
    navigation.preload('Profile', {userId});
  }, [navigation, userId]);
  // ...
}
```

The preloaded route stays mounted until it is pushed, so pushing it shows it at once; the stored snapshot
makes it open at once on later launches too. Preload is the navigator's own feature: Loom adds nothing to it
and needs no setting.

### Outside a navigator

For screens that do not need a route, `LoomScreenPrerender` renders them in the background:

```tsx
import {LoomScreenPrerender} from 'react-native-loom';

const SCREENS = [
  {id: 'profile', render: () => <Profile />},
  {id: 'settings', render: () => <Settings />},
];

function App() {
  return (
    <Providers>
      <Navigator />
      <LoomScreenPrerender screens={SCREENS} />
    </Providers>
  );
}
```

- Once the app is idle, each screen without a snapshot is rendered hidden, off screen and out of the
  accessibility tree, one at a time; it is captured as a visit would be and then unmounted.
- `id` must match the screen's `<LoomScreenSnapshot id>`, and `render` returns what goes inside it.
- Place it inside the providers the screens use (state, theme, data). A screen that needs its route
  (navigation params, focus hooks) cannot render outside the navigator: preload it instead.
- Effects run during the prerender as in any render: keep screens that start network requests or
  analytics on mount out, or guard those effects.
- `enabled={false}` pauses it, for example on a slow network or while the user scrolls.

It needs the Loom JS renderer, on iOS and Android.
