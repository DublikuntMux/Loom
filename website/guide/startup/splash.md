---
aside: false
---

# Splash screens

::: warning Experimental
First-screen snapshots are experimental and under development. Their behavior, APIs and stored format can change between releases. Use them with care: a snapshot is a copy of what was on screen, saved on the device. Keep private data out of it by marking such screens `sensitive`, wrapping private parts in [LoomShell](/guide/startup/loomshell), and calling `clearAll()` on logout ([Privacy](/guide/startup/privacy)).
:::

A native splash that waits for JavaScript would cover the replayed screen. Read this page if your
app has a splash and you turned snapshots on.

Hide the splash when the first replayed frame is drawn, and keep your normal JavaScript hide for
launches without a snapshot.

## Android

```kotlin
// On the UI thread, at the frame after the replayed views are placed.
LoomSnapshotEvents.addFirstFrameListener(
    object : LoomSnapshotEvents.FirstFrameListener {
      override fun onFirstReplayedFrame() { /* hide the splash, no fade */ }
    })
```

A listener registered after the frame has already happened runs at once.

## iOS

```objc
// On the main thread, once the replayed frame is committed.
[[NSNotificationCenter defaultCenter]
    addObserverForName:@"LoomSnapshotFirstFrame" object:nil
    queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
      // hide the splash, no fade: the replay is already underneath it
    }];
```

Register the observer before launch finishes.

Both fire at most once per process, and never on a miss.

## An animated splash drawn in JavaScript

The quickest way is `play` with a preset. The splash plays the animation itself on a normal launch,
and Loom plays the same values natively on a replayed one:

```tsx
import {LoomSnapshotSplash} from 'react-native-loom';

const {Target, presets} = LoomSnapshotSplash;

function Splash() {
  const [visible, setVisible] = useState(true);
  if (!visible) return null;
  return (
    <LoomSnapshotSplash play hold={500} animation={presets.reveal()} onFinish={() => setVisible(false)}>
      <View style={styles.background}>
        <Target id="logo">
          <Image source={logo} />
        </Target>
      </View>
    </LoomSnapshotSplash>
  );
}
```

Each preset takes `{logo, duration}`: `logo` is the `id` of the logo's `Target` (default `logo`).

### `fade()`

The splash fades out, in 250 ms.

### `zoom()`

The logo dips, then zooms past the screen while the background fades, in 450 ms.

### `reveal()`

The logo shrinks and fades while the background grows and fades, in 450 ms.

### `slideUp()`

The logo pops, then the splash slides up and away, in 500 ms.

### On a replayed launch

- `hold` only applies to a normal launch, while JavaScript is still loading. A replayed launch plays
  at once, so the splash never delays an app that is already on screen.
- `onFinish` runs when the splash is gone: after it plays, or at mount on a replayed launch.
- Without the Loom renderer, a `play` splash ends at mount.

### Your own animation

Or wrap the splash in `LoomSnapshotSplash` and describe its exit animation as keyframes. On a normal
launch the splash renders and animates the way you wrote it, and Loom draws it once. On a replayed
launch nothing renders in JavaScript: Loom shows the drawn splash over the replayed screen on its
first frame and plays the animation natively, before your JavaScript has loaded.

```tsx
import {LoomSnapshotSplash} from 'react-native-loom';
import {Easing, Keyframe} from 'react-native-reanimated';

const background = new Keyframe({
  0: {opacity: 1},
  60: {opacity: 1},
  100: {opacity: 0, easing: Easing.out(Easing.quad)},
}).duration(450);

const logo = new Keyframe({
  0: {opacity: 1, transform: [{scale: 1}]},
  80: {opacity: 0, transform: [{scale: 6}], easing: Easing.in(Easing.cubic)},
}).duration(450);

<LoomSnapshotSplash animation={{root: background, 'splash-logo': logo}}>
  <MySplash /> {/* contains <Image nativeID="splash-logo" ... /> */}
</LoomSnapshotSplash>
```

- `root` is the splash itself; any other key is the `nativeID` of a view inside it. Each target is
  drawn without the targets inside it, so a logo and its background animate on their own.
- A target is a Reanimated `Keyframe`, a plain keyframes object (`{0: {...}, 100: {...}}`), or
  `{keyframes, duration, delay}`. Keyframes animate `opacity`, `scale`, `translateX`, `translateY`
  and `rotate`, flat or in a `transform` array. Any easing function works: Loom samples the
  animation once per frame.
- The splash is drawn `captureDelay` ms after it mounts (default 300), so draw it in its first,
  still state: start your own animation after that, or once your data is ready. Or pass `play`:
  your keyframes then play on a normal launch too, moving the root and each `Target` by `id`.
- It is drawn again on the next normal launch after the app build, color scheme, window size or
  font scale changes.
- Keep it short: a replayed app is on screen within a few hundred milliseconds, and the splash
  plays over it. On Android a busy main thread pauses the animation rather than skipping it.
- The splash is never part of a route snapshot, and it covers the whole window while it plays
  (touches pass through to the screen below).

Make your native launch screen look like the splash's first frame, so nothing visibly changes
when the system splash hands over to it.

A splash drawn in JavaScript without `LoomSnapshotSplash` must not render on a replayed launch: its
first render would not match the replayed tree.

```js
const showJsSplash = !LoomSnapshot.isReplayed();
```
