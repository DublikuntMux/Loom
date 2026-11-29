---
aside: false
---

# Differences from Fabric

This page lists every deliberate difference between the Loom JS renderer and `ReactFabric`. Read it when something behaves differently after the switch.

| Behavior                                                  | `ReactFabric`                                                                          | Loom JS renderer                                                                                                                        |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Event listeners                                           | Updated while React renders, so a handler from a render that has not committed can run | Read from the props of the last commit                                                                                                  |
| `concurrentRoot` argument of `render`                     | Honored                                                                                | Ignored: every root is concurrent                                                                                                       |
| Hidden text (`Activity`, `Suspense` fallbacks)            | Throws `Not yet implemented`                                                           | Hidden                                                                                                                                  |
| Portals                                                   | Accepted for any root tag                                                              | The target must be the root tag of the root that renders the portal                                                                     |
| Nested attribute sets in a view config other than `style` | Supported                                                                              | Not supported; logged once in development, and the attribute is dropped                                                                 |
| `enableNativeEventTargetEventDispatching`                 | Honored                                                                                | See [JS events](/architecture/js-events#event-target-dispatching)                                                                       |
| Style attribute preprocessors                             | Read live                                                                              | Read when a host type is first used, so `StyleSheet.setStyleAttributePreprocessor` calls after the first render of that type are missed |

React Native's own view configs have no nested attribute set other than `style`. Check a custom
native component's `validAttributes` if it uses one.

A registered style (an object returned by `StyleSheet.create`) must not be mutated afterwards. In
development it is frozen, as on `ReactFabric`; in production a later mutation is not seen.

## Known limits

- Portals into another root are not supported.
- Nested attribute sets other than `style` are not supported.
- Style attribute preprocessors added after a host type's first use are missed.
- The Loom JS renderer is pinned to React 19.3 and `react-reconciler` 0.34.0. Another React
  version needs a branch of Loom built for it.
- A registered style mutated after `StyleSheet.create` is not re-sent in production.
