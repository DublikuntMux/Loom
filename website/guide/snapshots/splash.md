---
aside: false
---

# Splash screens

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

## A splash drawn in JavaScript

A splash drawn in JavaScript must not render on a replayed launch: its first render would not match
the replayed tree.

```js
const showJsSplash = !LoomSnapshot.isReplayed();
```
