---
aside: false
---

# JS events

The [Loom JS renderer](/architecture/js-renderer) has its own event system. It replaces the one
inside `ReactFabric`, with the same registration names, phases, `SyntheticEvent` fields and
responder protocol. Everything is in `src/Libraries/Renderer/loom/`:
`LoomEvents.js` (dispatch), `LoomEventUtils.js` (paths and listener execution),
`LoomResponder.js`, `LoomSyntheticEvent.js` and `LoomTouchHistory.js`.

<LoomDiagram name="jsrevents" />

## From native to JavaScript

Each node's `CREATE` carries the node's fiber, its **instance handle**. Native registers an event
target for the tag with that handle (`LoomEventManager`). When the platform reports an event for
a tag, native raises it through React Native's event dispatcher and, on the JavaScript thread,
calls the function the renderer registered with
`nativeFabricUIManager.registerEventHandler`:

```js
dispatch(handle, topLevelType, payload, category);
```

`handle` is the fiber (it can be `null`), `topLevelType` is the event's native name
(`topTouchStart`, `topScroll`, ...), `payload` is the native event object, and `category` is the
priority class native assigned. `fiber.stateNode` is the renderer's instance; both alternates of
a fiber share it.

A deleted node has no state: `fiber.stateNode` is `null`. The raw events still go out, and so do
the responder events of a responder that is still active, but no bridge event is built.

## Priority and batching

`category` is one of default, discrete, continuous and idle, assigned by native the way Fabric's
event pipeline assigns it. `dispatch`:

1. remembers the renderer's update priority and sets it to the React priority for `category`
   (default when the category is unknown);
2. runs everything below inside `reconciler.batchedUpdates`;
3. restores the previous priority in a `finally`.

So a state update made by any handler of the event is scheduled with the event's priority, and
all of them are batched. React flushes discrete work when the batch ends.

## What runs for one event

In order:

1. **Raw events.** `RawEventEmitter.emit(topLevelType, {eventName, nativeEvent})`, then
   `emit('*', ...)` with the same object. These run for every event, including ones for deleted
   nodes.
2. **Event target dispatching.** If React Native's
   `enableNativeEventTargetEventDispatching` flag is on (read once), the event goes to
   `dispatchNativeEvent(target, type, nativeEvent)` and steps 3 to 5 are skipped. See
   [below](#event-target-dispatching).
3. **Responder events are extracted.** Negotiation (`*ShouldSetResponder`, grant, termination
   request) runs now, in this step. The events that follow from it are queued.
4. **The bridge event is built** and queued last: its registration names come from the view
   config registry, `customBubblingEventTypes` or `customDirectEventTypes`. A type in neither
   throws `Unsupported top level event type "<type>" dispatched`. The lookup is made on every
   event, not cached, because the registry grows as view configs load.
5. **The queue runs in order**, and the first listener error is rethrown at the end.

So `onStartShouldSetResponder` and `onResponderGrant` run before `onTouchStart`.

## The path

`eventPath(handle)` returns the target fiber followed by each host-component ancestor
(`fiber.return` chain, filtered to React's host-component tag), up to the root. It follows the
React tree, so a portal's content bubbles through the portal's React parents, not its native
ones.

Listeners are read from `instance.currentProps`, the props of the last commit. A prop whose
value is neither a function nor falsy throws `` Expected `<name>` listener to be a function ``.

| Event kind                              | Listeners collected                                                                                                                                |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bubbling with `phasedRegistrationNames` | Capture names from the root down to the target, then bubble names from the target up to the root; only the target when the type has `skipBubbling` |
| Direct (a `registrationName`)           | The target only                                                                                                                                    |

The capture and bubble listeners are one list. `stopPropagation()` stops the rest of it, so it
stops both phases. Each listener runs with `event.currentTarget` set to the public instance of
the listener's node and `global.event` set to the event, both restored afterwards.

## Errors

A listener that throws does not stop the others. The first error is kept, every remaining
listener of every event in the dispatch still runs, and the error is rethrown once after the
queue, so it reaches the caller of `dispatch` and React Native's error reporting as an uncaught
error.

Two cases propagate at once and abort the rest of the dispatch: a `*ShouldSetResponder` listener
(it runs during negotiation) and the `onResponderGrant` and `onResponderTerminationRequest`
listeners, because their return values decide what happens next.

## Responder system

The responder state is one variable, the current responder fiber.

**Negotiation** runs for `topTouchStart`, `topTouchMove`, `topScroll` (unless the payload sets
`responderIgnoreScroll`) and `topSelectionChange` (only while a touch is being tracked). The
event type picks the config: `onStartShouldSetResponder`, `onMoveShouldSetResponder`,
`onScrollShouldSetResponder` or `onSelectionChangeShouldSetResponder`, each with a `Capture`
variant.

1. Start at the lowest host ancestor the target and the current responder share (the target if
   there is no responder).
2. Collect the two-phase listeners from there. When the responder itself is the common ancestor,
   only its ancestors are asked.
3. The first listener that returns true wins. If it is the current responder, nothing changes.
4. The winner gets `onResponderGrant`. Its return value `=== true` is `blockNativeResponder`.
5. With no current responder, the winner becomes the responder.
6. With one, it is asked `onResponderTerminationRequest`. Without a listener, or when it returns
   true, it gets `onResponderTerminate` (queued) and the winner takes over. Otherwise the winner
   gets `onResponderReject` (queued).

When the responder changes, the renderer calls
`nativeFabricUIManager.setIsJSResponder(node, isResponder, blockNativeResponder)`: `false` for
the old responder, `true` for the new one, both with the new grant's `blockNativeResponder`.

**After negotiation**, for the current responder: `topTouchStart` queues `onResponderStart`,
`topTouchMove` queues `onResponderMove`, and `topTouchEnd` or `topTouchCancel` queues
`onResponderEnd`, then `onResponderRelease` (end) or `onResponderTerminate` (cancel), and clears
the responder. Touch targets are native tags, not fibers, so no remaining touch can belong to
the responder: a touch end always releases it, as in Fabric.

The responder event order for one dispatch is therefore: negotiation listeners and grant (now),
then the queue: terminate or reject, start, move or end, release or terminate, and last the
bridge event.

## Touch history

`LoomTouchHistory.js` keeps the `touchHistory` object that responder events carry and
`PanResponder` reads for `gestureState`. It records every touch event whether or not there is a
responder: `topTouchStart` creates the touch's record (start and current position and time),
`topTouchMove` shifts current to previous, and `topTouchEnd` and `topTouchCancel` close it. It
also tracks the number of active touches and the index of the single active touch. A touch
without an `identifier` throws `Touch object is missing identifier.`

## Synthetic event

One class, not pooled. Its fields:

| Field                                                                          | Value                                                                          |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `type`, `eventPhase`, `bubbles`, `cancelable`, `isTrusted`, `defaultPrevented` | Copied from the native event                                                   |
| `timeStamp`                                                                    | The native event's `timeStamp` or `timestamp`, else `performance.now()`        |
| `nativeEvent`                                                                  | The native payload, untouched (its `target` is the numeric tag)                |
| `target`, `currentTarget`                                                      | Public instances, created lazily; `currentTarget` is `null` outside a listener |
| `dispatchConfig`, `_targetInst`                                                | The registration config and the target fiber                                   |
| `touchHistory`                                                                 | Set on responder events                                                        |

Methods: `preventDefault`, `stopPropagation`, `isDefaultPrevented`, `isPropagationStopped`,
`persist` (only makes `isPersistent()` return true) and `isPersistent`. `preventDefault` and
`stopPropagation` call the native event's own methods when it has them, and set `returnValue` or
`cancelBubble` otherwise.

## Event target dispatching

React Native has a newer path, `enableNativeEventTargetEventDispatching`, where events go to
public instances that are `EventTarget`s. When the flag is on, the Loom JS renderer calls React
Native's `dispatchNativeEvent` with the target's public instance after emitting the raw events,
and skips its own paths, listeners and responder system. Its behavior then is whatever React
Native's implementation does with the public instances this renderer creates. The renderer does
not implement `EventTarget` dispatching itself, and this path has no tests of its own. The flag's JavaScript default in React Native 0.89 is `true`, so check which value your app
runs with; this page documents the code path, not a verified behavior of React Native's side.

## Differences from Fabric

- Listeners come from committed props. Fabric reads them from props updated during render.
- No event pooling, so there is no pooled-event warning and `persist()` is a flag only.
- The registry lookup for an event's names is not cached.

## Related

- [JS renderer guide](/guide/js-renderer/)
