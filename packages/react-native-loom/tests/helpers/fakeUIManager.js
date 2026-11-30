/**
 * A fake `nativeFabricUIManager` for hydration tests: it answers the snapshot calls the JS renderer
 * makes at the start of a surface (`loomSnapshotReplayed`, `loomHydrationTree`) with a replay mirror
 * the test describes, and records the calls JS makes back (`loomSnapshotHydrated`,
 * `loomSnapshotMismatch`, `loomSnapshotCapture`, ...).
 *
 *   const {mirror, node, text} = require('../../../../../tests/helpers/fakeUIManager');
 *   const fake = installFakeUIManager({
 *     tree: [node(11, 'RCTView', [text(12, 'hello')])],
 *   });
 *   ... render ...
 *   expect(fake.calls.hydrated).toEqual([1]);
 *   fake.uninstall();
 *
 * The mirror rows have the shape the native replay returns (see `createHydratable` in
 * LoomHostConfig.js): `[tag, jsType, nativeType, propsHash, text|null, children, placeholderTags,
 * [boundariesOpened, boundariesClosed]]`.
 */
'use strict';

/** A view row. `children` are rows built with `node` / `text`. */
function node(tag, jsType, children = [], {nativeType = jsType, propsHash = 0, placeholders = [], open = 0, close = 0} = {}) {
  return [tag, jsType, nativeType, propsHash, null, children, placeholders, [open, close]];
}

/** A raw text row. */
function text(tag, value) {
  return [tag, 'RCTRawText', 'RCTRawText', 0, value, [], [], [0, 0]];
}

/**
 * Installs `global.nativeFabricUIManager`. Options:
 * - `tree`: the mirror rows (`loomHydrationTree` returns them); `null` makes the replay report a miss.
 * - `replayed`: what `loomSnapshotReplayed` returns (default `tree != null`).
 * - `settings`: the object `loomSettings` returns (merged over the defaults below).
 * Returns `{ui, calls, uninstall}`; `calls` collects every call JS makes back, by name.
 */
function installFakeUIManager({tree = null, replayed = tree != null, settings = {}, extra = {}} = {}) {
  const previous = global.nativeFabricUIManager;
  const calls = {
    replayedQueries: [],
    hydrated: [],
    mismatch: [],
    capture: [],
    disable: [],
    trace: [],
  };
  const ui = {
    loomSettings: {snapshot: true, snapshotTrace: false, ...settings},
    loomSnapshotReplayed(rootTag) {
      calls.replayedQueries.push(rootTag);
      return replayed;
    },
    loomHydrationTree() {
      return tree;
    },
    loomSnapshotHydrated(rootTag) {
      calls.hydrated.push(rootTag);
    },
    loomSnapshotMismatch(rootTag, reason) {
      calls.mismatch.push([rootTag, reason]);
    },
    loomSnapshotCapture(rootTag, routeKey, list, maxAgeMs) {
      calls.capture.push({rootTag, routeKey, list, maxAgeMs});
    },
    loomSnapshotDisable(routeKey) {
      calls.disable.push(routeKey);
    },
    loomSnapshotTrace(message) {
      calls.trace.push(message);
    },
    ...extra,
  };
  global.nativeFabricUIManager = ui;
  return {
    ui,
    calls,
    uninstall() {
      if (previous === undefined) {
        delete global.nativeFabricUIManager;
      } else {
        global.nativeFabricUIManager = previous;
      }
    },
  };
}

module.exports = {installFakeUIManager, node, text};
