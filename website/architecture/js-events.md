---
aside: false
---

# JS events

This page explains how a native event reaches your `onPress` under the
[Loom JS renderer](/architecture/js-renderer): the handle native passes back, priority and
batching, and the two dispatch paths. It is for contributors. Apps see the same registration names,
phases, event fields and responder behavior as with Fabric.

<LoomDiagram name="jsrevents" />

## From native to JavaScript

Every node's `CREATE` op carries its fiber, as the node's **instance handle**. Native registers an
event target for the tag with that handle (`LoomEventManager.cpp`). When the platform reports an
event, native calls the function the renderer registered with
`nativeFabricUIManager.registerEventHandler`, on the JavaScript thread:

```js
dispatch(handle, topLevelType, payload, category);
// handle        the fiber of the target (null if the node is gone)
// topLevelType  'topTouchStart', 'topScroll', 'topLayout', ...
// payload       the native event object; payload.target is the numeric tag
// category      the priority class native assigned, as Fabric's pipeline does
```

`fiber.stateNode` is the renderer's instance, and both alternates of a fiber share it. A node that
has been deleted has no `stateNode`. Its raw events are still emitted, and so are the responder
events of a responder that is still active, but no listener runs on it.

## Priority and batching

```js
function dispatch(handle, type, payload, category) {   // trimmed from LoomEvents.js
  const previous = getCurrentUpdatePriority();
  setCurrentUpdatePriority(priorityFor(category));   // discrete, continuous, default or idle
  try {
    reconciler.batchedUpdates(() => dispatchInBatch(handle, type, payload));
  } finally {
    setCurrentUpdatePriority(previous);
  }
}
```

Every state update made by any handler of the event gets the event's priority, and all of them are
batched. A tap's updates are discrete, and React flushes them when the batch ends. A scroll
handler's updates are continuous.

## Two dispatch paths

```js
function dispatchInBatch(handle, type, payload) {
  RawEventEmitter.emit(type, {eventName: type, nativeEvent: payload});   // always, even for deleted nodes
  RawEventEmitter.emit('*', {eventName: type, nativeEvent: payload});
  if (FeatureFlags.enableNativeEventTargetEventDispatching()) {          // read once
    dispatchNativeEvent(publicInstanceOf(handle), type, payload);        // React Native's dispatch
  } else {
    extractAndRun(handle, type, payload);                                // Loom's own
  }
}
```

The flag is React Native's own, and in React Native 0.89 it defaults to `true`, the same switch
Fabric's renderer uses. `LoomEvents-test.js` runs every case under both values: capture and bubble
order, `stopPropagation` in each phase, direct events, responder negotiation and stealing,
`PanResponder`, and `Pressable`.

### With the flag on: React Native's EventTarget dispatch

The renderer hands the event to React Native's `dispatchNativeEvent`, with the target's public
instance:
- **The responder step comes first.** It is React Native's `ReactNativeResponder.js`, before any
  listener.
- **Then the EventTarget dispatch** runs capture and bubble over public instances, using the view
  config's event names.

Loom's job on this path is to create public instances that behave like Fabric's. Its own listener
and responder code below doesn't run.

### With the flag off: Loom's own dispatch

`LoomEvents.js`, `LoomEventUtils.js`, `LoomResponder.js`, `LoomSyntheticEvent.js` and
`LoomTouchHistory.js` implement what `ReactFabric`'s event plugins do. For one event:

1. **Negotiate the responder now.** `*ShouldSetResponder`, the grant and the termination request
   run immediately. The events that follow from them are queued.
2. **Build the bridge event** and queue it last. Its names come from the view config registry
   (`customBubblingEventTypes` or `customDirectEventTypes`), looked up on every event because the
   registry grows as view configs load. An unknown type throws
   `Unsupported top level event type "<type>" dispatched`.
3. **Run the queue in order.** The first listener error is rethrown at the end.

So `onStartShouldSetResponder` and `onResponderGrant` run before `onTouchStart`.

**The path.** `eventPath(handle)` is the target fiber, then each host ancestor up the `fiber.return`
chain to the root. It follows the React tree, so a portal's content bubbles through its React
parents, not its native ones.

```text
<View onTouchStartCapture={a} onTouchStart={b}>      root
  <View onTouchStart={c}>                            target

listeners, in order:  a (capture, root → target)   c, b (bubble, target → root)
```

- **Listeners come from `instance.currentProps`,** the props of the last commit. A value that is
  neither a function nor falsy throws `` Expected `<name>` listener to be a function ``.
- **A direct event** (one with a `registrationName`, like `onLayout`) runs on the target only. So does
  a bubbling event whose type sets `skipBubbling`.
- **Capture and bubble are one list,** so `stopPropagation()` stops the rest of both.
- **Each listener sees the right context.** `event.currentTarget` is set to its node's public
  instance and `global.event` to the event, and both are restored afterwards.

**Errors.** A listener that throws doesn't stop the others. The first error is kept and rethrown
once, after the queue, as an uncaught error. Three listeners propagate their error at once, because
their return value decides what happens next: a `*ShouldSetResponder`, `onResponderGrant` and
`onResponderTerminationRequest`.

## The responder (Loom's path)

The responder state is one variable: the current responder fiber.

**Negotiation** runs for `topTouchStart`, `topTouchMove`, `topScroll` (unless the payload sets
`responderIgnoreScroll`) and `topSelectionChange` (only while a touch is tracked). The event picks
the config: `onStartShouldSetResponder`, `onMoveShouldSetResponder`,
`onScrollShouldSetResponder` or `onSelectionChangeShouldSetResponder`, each with a `Capture`
variant.

```text
1. Start at the lowest ancestor the target and the current responder share (the target if none).
2. Ask the should-set listeners from there, capture first. The first to return true wins.
3. The winner gets onResponderGrant; a return of true means blockNativeResponder.
4. No current responder: the winner becomes it.
   A current responder: ask it onResponderTerminationRequest.
     no listener, or true  → it gets onResponderTerminate; the winner takes over
     false                 → the winner gets onResponderReject
5. On a change: nativeFabricUIManager.setIsJSResponder(node, isResponder, blockNativeResponder)
```

After negotiation, the current responder gets:

| Event | Queued for the responder |
|---|---|
| `topTouchStart` | `onResponderStart` |
| `topTouchMove` | `onResponderMove` |
| `topTouchEnd` | `onResponderEnd`, then `onResponderRelease`, and the responder is cleared |
| `topTouchCancel` | `onResponderEnd`, then `onResponderTerminate`, and the responder is cleared |

Touch targets are native tags, not fibers, so a touch end always releases the responder, as in
Fabric.

**Touch history.** `LoomTouchHistory.js` keeps the `touchHistory` that responder events carry and
`PanResponder` reads for `gestureState`. It records every touch, with or without a responder:
- `topTouchStart` creates a record with the start position and time;
- `topTouchMove` moves current to previous;
- `topTouchEnd` and `topTouchCancel` close it.

A touch without an `identifier` throws `Touch object is missing identifier.`

## The synthetic event (Loom's path)

One class, not pooled:

| Field | Value |
|---|---|
| `type`, `eventPhase`, `bubbles`, `cancelable`, `isTrusted`, `defaultPrevented` | Copied from the native event |
| `timeStamp` | The native `timeStamp` or `timestamp`, else `performance.now()` |
| `nativeEvent` | The payload, untouched |
| `target`, `currentTarget` | Public instances, made on first read; `currentTarget` is `null` outside a listener |
| `touchHistory` | Set on responder events |

`preventDefault` and `stopPropagation` call the native event's own methods when it has them, and
set `returnValue` or `cancelBubble` otherwise. `persist()` only makes `isPersistent()` return true.

## Differences from Fabric

- **Listeners come from committed props.** Fabric reads them from props updated during render.
- **There is no event pooling,** so there is no pooled-event warning, and `persist()` is only a flag.
