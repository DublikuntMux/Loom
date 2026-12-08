# What keeps working

A library that still uses Fabric's C++ contracts works: under Loom they are rerouted to Loom's own
code, or are safe no-ops. This is the same in every flavor (debug, release, profiling).

- **`ShadowTree::commit` on nodes the library holds**: Rerouted: the props the commit changes are applied to Loom's nodes; other commits run the transaction on the surface's empty root and its commit hooks.
- **`UIManager::registerCommitHook` / `registerMountHook`**: Kept: commit hooks run on those commits, mount hooks on `reportMount`.
- **`UIManager::getNewestCloneOfShadowNode`, `getRelativeLayoutMetrics`**: Rerouted to Loom's layout.
- **`ShadowTree::getCurrentRevision`, `ShadowTreeRegistry::enumerate/visit`**: The surface's registry and its root revision (empty root).
- **`MountingCoordinator::setMountingOverrideDelegate`**: Accepted; never called, because Loom produces no mounting transactions.
- **State updates from native code**: Rerouted to the node's component.
- **Animation backend**: Rerouted to Loom's animation lane; C++ Animated writes typed props, Reanimated's JS props and RN's typed `AnimatedProps` are read directly (no `folly::dynamic`).
- **Differentiator, `ShadowViewMutation` lists, `StubViewTree`, Fabric layout animations, the view-transition module, Fabric's mounting manager**: No-ops (the code is not compiled; the symbols stay, so libraries still link).

Every symbol React Native exports stays exported, so a library built against React Native links
and loads. The fallback keeps it working; the Loom API is how you get Loom's behavior and speed.
