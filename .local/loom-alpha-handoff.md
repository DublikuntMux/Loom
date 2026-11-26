# Loom alpha: handoff note

The working log for `.local/loom-alpha-plan.md`. Each phase agent keeps this file current while it works,
so the next agent can continue from it without re-deriving anything. Edit in place. Keep it factual and
short.

## Status
| Phase | State | Agent | Last commit |
|---|---|---|---|
| 0 | approved | Phase 0 implementer | 8c32857 |
| 1 | approved | Phase 1 implementer | see Phase 1 log |
| 2 | approved | Phase 2 implementer | 4ffc369 |
| 3 | implemented, in review | Phase 3 implementer | see Phase 3 log |
| 4 | not started | | |
| 5 | not started | | |
| 6 | not started | | |
| 7 | not started | | |

## Environment
- Repo: `/Users/ammarahmed/Work/react-native-resha`, branch `feat/loom-js-renderer`. Single checkout, no
  worktrees.
- Android: Sony SO-01M, adb serial `QV7120NC26` (the JS renderer and signals bench device).
- iOS devices: "Ammar’s iPhone" (iPhone XS Max, devicectl id `692A426E-723A-5A91-8C79-742D24184BFC`), and
  "Aqsa’s iphone" (iPhone 15 Pro Max, `2212A6BE-A015-5352-8091-E4B1D384F332`). Simulators are available.
  - iOS free-team install rule: to swap apps, uninstall one, install, then the others. Removing all of
    them drops certificate trust.
- The uncommitted `website/` changes and the untracked `website/*` files predate this plan. Leave them
  alone until Phase 7, and never commit them in phases 0-6.

## How to run things (fill in as you learn them)
- JS tests (Jest): `yarn test:js` in `packages/react-native-loom` (config `jest.config.js`; `yarn test` runs JS and node tests)
- Node tests: `yarn test:node` (= `node --test tests/*.test.js`; the plan's `node --test tests/` fails on Node 22, which treats a directory argument as a module)
- Overrides check: `node packages/react-native-loom/bin/loom.js validate`
- C++ headless tests: `yarn test:cpp` (= `sh scripts/test-cpp.sh`; materializes the bench app's tree into `build/loom-core/react-native`, builds `hosts/headless`, runs ctest; ~5+ min cold, fetches gtest on first run)
- Bench app builds: Android `apps/loom-bench-app/bench/build.sh [stock|js|on]` (APKs in `.local/bench/real-world/`);
  iOS `SIMULATOR=1 apps/loom-bench-app/bench/build-ios.sh stock|js|on` (products in `.local/bench/real-world/ios-sim-products`).
  Both compile Loom from source (no Maven prebuilt exists for 0.89.0-rc.0).
- Fresh-install smoke: `packages/react-native-loom/scripts/fresh-install-smoke.sh --work /private/tmp/claude-501/loom-fresh
  [--apps rn,expo] [--platforms android,ios] [--clean]`. Creates apps outside the repo; see "Phase 1" below.
- TypeScript fixture: `node --test tests/types.test.js` (tsc over `tests/types/fixture.tsx`; typescript is a dev dependency).
- View-count and pixel check: `apps/loom-bench-app/bench/check.sh`
- Signals cost (Phase 3c): `node apps/loom-bench-app/bench/run.js --platform android --device QV7120NC26 --variants loom-js --suites signals-cost --rounds 1 --out <file>.jsonl`
  (`--variants` is the `js` build with the Loom JS renderer; the suite is `src/suites/definitions.ts` `signals-cost`, the screen `src/screens/signalsCost.tsx`).
  The numbers are `cpu.sc-<case>-<arm>.{mainMs,jsMs,totalMs}` and `frames.sc-<case>-<arm>.*` rows in the jsonl, plus `[bench] sigcost` lines in `<out>.profile.jsonl`.
  After a JS-only change: `npx loom materialize --force` in the app, then `bench/repack-js.sh <apk>=<apk>`.
- Debug app and the development overlay (Phase 3d): `LoomDevOverlay` renders only where `__DEV__` is true, so it needs a Debug build plus Metro (see the Phase 3 log).

## Phase log
<!-- One section per phase: what was done (commit hashes), decisions taken and why, verification output
summary, open issues and anything deferred, gotchas for the next agent. -->

### Phase 0: test harness and baseline
Commits: 03c24ef, ae5ec6b, 091d0bb, c799595, 13162a4, plus the test-cpp.sh download-cache commit (last).
- Jest: `jest.config.js` (rootDir = package, CommonJS, no transform, `tests/helpers/jest-setup.js` sets
  `IS_REACT_ACT_ENVIRONMENT` and hides react-test-renderer's deprecation message). Dev deps: jest 29.7,
  react 19.3.0, react-test-renderer 19.3.0 (yarn.lock regenerated at the workspace root; large diff because
  react-native's deps are now hoisted). Scripts: `test:js`, `test:node`, `test`, `test:cpp`.
- `materialize.test.js` failed identically on `main` (lib/materialize.js and the test are unchanged vs main).
  Cause: the test planted a stale file materialize never wrote, but materialize only removes files recorded in
  `.loom-files.json` (by design, so Gradle/CMake outputs survive). Fixed the test to record the file as
  previously written (exports `FILES`); assertions unchanged.
- Test files: `package.json` `files` now excludes `src/**/__tests__`, `src/**/tests` and `android-tests`.
  The 7 C++ test entries in overrides.json stay (the Android `LOOM_BUILD_CPP_TESTS` opt-in and the headless
  CMake compile them from the materialized tree in this monorepo) but carry `"devOnly": true`: validate does
  not require the file, materialize and the stamp skip it when absent. `unlistedFiles` ignores
  `__tests__`/`tests` dirs under src; `test`-type entries are no longer required on disk.
- `scripts/test-cpp.sh`: see "How to run things".
- Hydration helper: `tests/helpers/fakeUIManager.js` (`installFakeUIManager({tree})`, `node()`, `text()`),
  exercised by `LoomHydrationHelper-test.js`. Phase 5 tests build on it.
- C++: 4/4 ctest pass (loom-core-tests and loom-core-headless-tests, main and background; 162 tests in
  loom-core-tests). RESOLVED (8c32857): `LoomWorkerTest.DoesNotAdvanceUntilMountIsAcknowledged` was a test bug, not a worker
  bug. `computeAhead` (commit and forget) defaults on in the headless build, so the worker legitimately
  computes the next job without waiting for the apply; the test asserted the acknowledgement-gated mode but
  never pinned it (`LoomWorkerTest.cpp`, the sibling `MountFailureInvalidatesBeforeNextJobRuns` does). It
  passed only while the worker thread had not yet run job 2. Fix: `ScopedSetting(ComputeAhead, 0)`. 500
  repeats each in main and background (also shuffled), full `yarn test:cpp` 4/4.
  Cold test-cpp.sh without the download cache takes very long (boost from github).
- Gotcha: watchman prints a recrawl warning under jest; harmless.


### Phase 1: release hygiene and the native layer
Commits (oldest first): fe8648a, 57ee088, 8ff21d4, 07952dc, 21a36a2, cdcf715, c10d973, 17e425f, ec00fd6, and later
`build(loom)`/`fix(loom)` commits that only touch `scripts/fresh-install-smoke.sh` (see `git log -- packages/react-native-loom/scripts/fresh-install-smoke.sh`).
- 1 Logging: `LoomMarks::buildMarker` deleted; `mark` logs only with `snapshot`+`snapshotTrace` on (or via a sink);
  `LoomMarks::traceEnabled()` guards string building; per-node "no JS record" and the INFO route lines moved to
  `trace`. Real failures keep one WARNING line each.
- 2 JS traces: `Snapshot.tracing()` (cached boolean from `loomSettings`) guards every remaining trace; mirror-container,
  first-hydratable, canHydrate* hit/miss and the long concatenations removed. Hydration misses only count.
- 3 Launch key: `LoomSnapshotEvents.setLaunchKey/getLaunchKey` (Android), `+[RCTSurfacePresenter loomSetSnapshotLaunchKey:]`
  (new header `React/Fabric/RCTSurfacePresenter+Loom.h`) or the `LoomSnapshotLaunchKey` default (iOS, also settable by launch arg).
  `snapshotRoute` extra and `-LoomSnapshotRoute` parsing removed; bench MainActivity.kt sets the key by reflection. The
  stderr echo in `LoomLog` (iOS) removed. `__loomProfile` was already gated on `LOOM_PROFILE`.
- 4 Safe-area hack: a replayed view now gets an emitter whose target `LoomEventManager::trackReplayEmitter` watches; a
  listener on the event dispatcher parks its events (as `SharedEventPayload`, since payloads need a runtime) and replays
  them at `registerTarget`. The KVC `_initialInsetsSent` write and forced `layoutIfNeeded` are gone. NOT verified on a
  device (needs a replayed launch with safe-area-context; Phase 5 snapshot verification should exercise it).
- 5 Deferred cleanup: `unregisterTarget`/`clearSurface` already dropped entries; `LoomRenderer::dropSubtree` and the
  destructor now also release replay-tag nodes that never had a target. C++ tests added (164 pass).
- 6 Expo plugin: options `snapshot`, `snapshotTrace`, `jsFold` (manifest `loom.*` and the `Loom` plist dictionary).
  Tests stub `expo/config-plugins`. No launch-key wiring needed (it is app code).
- 7/8 Entry + types: `index.js` re-exports the API from `react-native/Libraries/Loom` (Loom build) else `inert.js`;
  `index.d.ts`, `src/Libraries/Loom/index.d.ts`, `tests/types/` (tsc fixture). Signals of number/string/boolean type as
  that primitive (`SignalCore<T> & T`) so stock `View`/`Text` accept them. Also fixed: `index.js` threw at load (`jsFold`
  defined twice).
- 9/10 Metro: `assertAppReactVersion` (series 19.3) in `lib/jsRenderer.js`, called from `withLoom`; `react/jsx-dev-runtime`
  routed to `LoomJsxRuntime.js` (`jsxDEV`; `jsxs` is now distinct). Finding: babel-preset-expo 58 in dev emits
  `react/jsx-runtime`, not `jsx-dev-runtime`; both are routed and tested.
- 11 Versions: added `react` peer `>=19.3.0 <19.4.0`, podspec repo URL, README wording; `tests/versions.test.js`.
- 12 Smoke script: `scripts/fresh-install-smoke.sh`.
Verification: see the report. Gotchas:
- Hermes is downloaded from a GitHub tarball and can crawl on this network; seed it with `HERMES_TARBALL=<bench app>/node_modules/.loom/react-native/sdks/download/hermes.tar.gz`
  plus `GRADLE_ARGS="-x :react-native:packages:react-native:ReactAndroid:hermes-engine:downloadHermes"` (or `--offline`
  when every other dependency is cached).
- Expo arms are BLOCKED by the ecosystem: Expo SDK 58 (latest) pins RN 0.88.1; its template (`fabricEnabled` in
  MainActivity.kt) does not compile on RN 0.89, and without moving RN `loom materialize` refuses 0.88. iOS Expo pod
  install also hit a Ruby `quirks_mode` error. Re-run `--apps expo` once an Expo SDK targets RN 0.89.
- No Maven prebuilt for 0.89.0-rc.0, so the smoke compiles Loom from source. Disk is tight (~30 GB free): use `--clean`.
- The `jsx-dev-runtime`/React-version checks run whenever `withLoom` is applied (the JS renderer ships in every Loom build).
- Verification run (Phase 1): `yarn test` 73 jest + 35+ node tests green; `validate` 222 overrides; `yarn test:cpp` 4/4 ctest
  (164 gtests). Fresh-install smoke: bare RN app PASS on Android (Sony, jsRenderer fabric and loom) and iOS simulator
  (both); no LOOM_MARK/LOOM_TRACE lines; screen text shows `renderer=loom js=<arm>`. Expo arms blocked (see gotchas).
- `check.sh`: the stored baselines were from another device, so I re-baselined stock on the Sony (old ones are in
  `.local/bench/baselines/android-emulator-backup`). Loom (js variant, fresh build) PASS on inline/home/chats/shop with
  pixels=0; notes has ReactViewGroup 99 vs stock 103 (fewer than stock, but 1 more than `allow.json` expects: the
  allowance was tuned on the old device). The bench data server must be running (`node apps/loom-bench-app/server/index.js`)
  and `adb reverse tcp:8099 tcp:8099`; use `DEVICE=<serial>`.

#### Phase 1 review follow-ups
- Expo arms accepted as blocked until an Expo SDK targets RN 0.89 (plan Phase 7 has an "Expo SDK on RN 0.89" note).
- Signal typings (`ReadonlySignal<T> = SignalCore<T> & T` letting `sig.toFixed(2)` type-check): superseded by Decision 1;
  Phase 3 rewrites the typings (`useLoomSignal` with `.value`, honest object types, Babel plugin removed). Left unchanged in Phase 1.
- Item 4 redesign: the first version put a listener on the app's shared EventDispatcher; on a real replay launch
  Reanimated's own listener called `InstanceHandle::getTag()` on a replay emitter's null instance handle and crashed
  (SIGSEGV in `ReanimatedModuleProxy::handleRawEvent`). Now replayed views get emitters built from per-component descriptors
  bound to a PRIVATE dispatcher (`LoomEventManager::replayDispatcher`, `RCTSurfacePresenter.mm`
  `directReplayEmitterForSurface`): no shared listener sees them, there is no listener, lock or raw-pointer map on the
  shared path (zero per-event cost versus Fabric), and nothing keyed by pointer. Parked events are keyed by the
  event's ShadowNodeFamily (surface, tag) and cleaned by `unregisterTarget`/`clearSurface` as before.
- iOS replay verified on the simulator (bench `js` build, notes route, `-LoomSnapshot YES -LoomSnapshotTrace YES
  -LoomSnapshotLaunchKey notes -BenchShots 22000`): replay hit, topInsetsChange parked and replayed, hydration
  instances=140 texts=36 hits=36 misses=0 staleRoots=0, view tree class counts equal to the non-replay launch.
  The `-BenchShots` tree (`Library/Caches/shot-<ms>.txt` in the app container) is the iOS view-count tool.
  The "recoverable error #418" in the iOS and Android replay logs is pre-existing (Phase 2.3).
- `allow.json` (Sony baseline, kept next to `android-emulator-backup`): `notes` stays -5 ReactViewGroup (Loom 98 vs stock 103; once seen as 99); `check.sh android` is green on all five screens.


### Phase 2: JS renderer correctness
Commits: e31eef6 (events tests), 4ca6b42 (hydration mismatch), 69ba4cd (exports test), 12732ce (fold holes jsxs).
- Run: `yarn test` = 106 jest + 35 node; `validate` 222. New jest infra: `tests/helpers/rn-transform.js` (Babel: hermes parser, flow strip,
  commonjs, jsx) loads real RN sources (dispatchNativeEvent, ReactNativeElement, PanResponder, Pressable) under jest; `rnContract.js`,
  `fakeNativeDOM.js` fake only the natives. devDependencies added use ranges already in yarn.lock.
- 1 Events: `LoomEvents-test.js` runs 9 scenarios with the flag on and off (bubble/capture, stopPropagation, direct event, responder grant/release,
  capture steal, PanResponder, Pressable onPress). Both paths pass; LoomEvents.js unchanged (flag-off path kept, flag-on hands to RN). Stock default is
  `true` (JS-only flag, nothing overrides it; static check, not a stock-device probe). On the Sony, loom-js (flag on) a tap on a feed post opens it.
- 2 iOS inline Text: NOT reproducible. Simulator, clean defaults (I deleted stale `LoomSnapshot*`/`LoomJsRenderer` defaults), fabric-js vs loom-js on the
  inline screen: identical PNG (RMSE 0), the "Tag xyz after" pill and text paint. No renderer change. `check.sh` has no iOS mode (exits 2), so the
  "add the row to check.sh ios inline" step was not done; needs an iOS pixel mode first.
- 3 Hydration (#418 contradiction): React reports a real element mismatch inside a Suspense boundary that hydrates after the container committed
  (notes: boundary content RNSScreen unadopted, `clearSuspenseBoundary`). `misses` counted only text probes and was printed at container commit, before
  the boundary pass; production message is "Minified React error #418" so message matching never fired. Fix: mismatch reported once per root from
  `clearContainer` / `clearSuspenseBoundary*` (LoomHostConfig `reportHydrationMismatch`); `loomSnapshotHydrated` now sent only when container and all
  boundaries settled with no mismatch (so the 2-in-a-row streak is not reset by the container commit). `snapshot_hydrate_end` mark therefore moves to
  boundary settle on screens with boundaries. Tests run the production reconciler (`LoomHydrationMismatch-test.js`).
- 4 Exports: `LoomRendererExports-test.js` (list equals ReactFabric-prod exports + `reconciler`; RendererImplementation/shim members; private-interface names).
- 5 jsxs: already forwarded to real.jsxs (Phase 1) and 19.3 behaviour confirmed (jsxs marks children validated). Found and fixed a real dev bug: folded block
  holes were a dynamic list and warned "unique key" (LoomFold.js, test LoomFold-test.js).
- Verification: check.sh android inline/home/chats/notes/shop PASS pixels=0 on the Sony; `tti:home` once: fabric-js 470ms, loom-js 446ms.
  Not run: compat app full screen list on Android/iOS (full native builds), `check.sh ios` (not implemented), the other Android screens beyond the five.
- Gotchas: bench `run.js` installs `.local/bench/real-world/app-js.apk` (I overwrote it with a JS repack of Phase 2; `bench/repack-js.sh` after `loom materialize --force`).
  Replay logs on Android: /tmp-free recipe = setprop debug.loom.snapshot/snapshot_trace 1, launch twice with `--es snapshotRoute <screen>`.


#### Phase 2 review fixes
Commits: 9c68a31 (hydration tail), a8c2bd2 (check.sh iOS), 4ffc369 (debug commit validator).
- **#418 root cause.** Capture prunes the part of a long list below the fold (`LoomRendererSnapshot.cpp` prune, kept rows = window x margin + 2), and a list
  can also have grown. React then asks for a host node after the last replayed child; the mirror has none, so React throws a hydration mismatch and
  client-renders the whole Suspense boundary (notes: three react-native-screens `RNSScreen` boundaries; the third held the list). Proof: with pruning
  effectively off (`debug.loom.prune_margin 9.9`, `prune_min_rows 100`: `snapshot prune totals dropped=0`) the mismatch disappears. Not a mark
  mismatch (`sb/se` line up) and not a type/nativeType difference. Fix (LoomHostConfig `tailSlot`, `getFirstHydratableChild`,
  `getNextHydratableSibling`, `hydrateInstance`/`hydrateTextInstance` tail branch): past the last replayed child of a parent, hydration hands React a
  tail slot that becomes a normally created node (CREATE/append like a client render); a replayed child of the wrong type or text is still a mismatch.
  Tests in `LoomHydrationMismatch-test.js` (pruned list, boundary shape that hydrates in a later pass, real mismatch still reported).
- **Relaunch results (cold, capture then 3 replays).** Sony: notes, chats, shop: replayed, no `hydration mismatch`, no recoverable error,
  `snapshot_hydrate_end` each launch, never disabled; home is not captured at all (`capture skipped: unsupported prop NitroImageView.image`, by design).
  View count replay vs plain launch on notes: 323 ReactViewGroup both. iOS simulator (bench js build, Release): same for notes (795 views each launch),
  chats (1751-1755, live data), shop (641); home not captured. Logs: `log stream --predicate 'eventMessage CONTAINS "LOOM_"'`.
- **check.sh iOS** (`check.sh baseline ios ...`, `check.sh ios all`): launches the bench app per screen with `-BenchShots`, class counts from
  `recursiveDescription`, pixels from the window picture minus the bottom tab bar; `allow.json` gets optional `_tolerance` per screen/class (counts
  that move on live data) besides the existing per-class allowance and `_pixels`. iOS baselines in `.local/bench/baselines/ios`; stock/Loom pixel
  differences are sub-pixel text edges (allowances = observed + ~15 %, reasons in allow.json). The stock iOS app had to be rebuilt (the Nov 21 one
  ignored `-BenchScreen`); I deleted `ios-dd/dd-js` and `dd-stock` (rebuildable DerivedData) for disk.
- **Compat app, Android (Sony, debug build via scripts/build.sh android bg + Metro on 8082, `debug.loom.js_renderer loom`)**: first failed on every
  screen with "Invalid loomCommit buffer": the debug-only validator (`LoomCommitApply.cpp`, `#ifndef NDEBUG`) rejected a CREATE whose parent is the
  surface root. Fixed (4ffc369). Then 22/22 screens pass (vision-camera needs the camera permission granted first: it failed once with the prompt open,
  passes after `pm grant`). react-native-gesture-handler is touch-only (maestro), not run.
- Gotchas: Metro on 8081 may belong to another project (notesnook here): use `--port 8082` and `adb reverse tcp:8081 tcp:8082`; `watchman
  watch-del-all` first or the bundle hangs at 0 %. iOS compat Debug fails to start with `NativeMicrotasksCxx could not be found` on both js arms
  (open item below).
- **Compat app, iOS simulator (iPhone 17 Pro).** The Debug build (scripts/build.sh ios bg) does not start on either JS arm: red box
  `NativeMicrotasksCxx could not be found` (from `setUpReactDevTools`); same with `LoomJsRenderer fabric`, so it is not the JS renderer. NOT investigated
  further and NOT compared with a stock Debug build (needs a stock pod install). Open item. I built a Release build instead
  (`xcodebuild -workspace LoomCompatApp.xcworkspace -scheme LoomCompatApp -configuration Release -derivedDataPath build/release`, camera privacy granted
  with `simctl privacy grant camera`) and ran `-scenario all` under `LoomJsRenderer loom`: summary screen "done 22/22 pass", no red box.
  `Release` has no log output; read the summary screen (screenshot). The Debug pods needed `rm ios/.variant` + rebuild to refresh pods.


### Phase 3: signals, made complete and proven
Commits (oldest first): 5a5cc85 (3a 1-5: `useLoomSignal`, no implicit conversion, render-read warning, types, Babel plugin removed), d07a340 (bench Signals screen),
d089ac7 (3a.6 fold eligibility), 773b282 (3b C++: paint lane keys, text leaf, JSI value conversion), dc9f6ef (3b JS: any prop native, nested style signals, lifetime, errors),
5b390fb (perf: bound commits wait behind React), 5503413 (3c bench suite), 018e407 (snapshot store list/delete), 1f438b3 (3d event stream, DevTools values, overlay),
00e6f5d (perf: one native batch per tick), be3ee08 (3c report script, overlay on the Signals screen), plus the docs/results commits at the end (see `git log`).

**3.0 iOS Debug build.** Not reproducible any more. The existing compat Debug simulator build (`ios/build/derived`, variant `bg`, pods from Nov 26) starts on both
arms (`LoomJsRenderer loom` and `fabric`) and runs the `-scenario all` list; no `NativeMicrotasksCxx` red box. The Phase 2 red box came from stale pods (the note there:
"Debug pods needed `rm ios/.variant` + rebuild"): `NativeMicrotasksCxx` is served by `DefaultTurboModules::getTurboModule`
(React-defaultsnativemodule), which the Loom overrides do not touch. A stock Debug build was not needed (the cause is not Loom's). No code change.

**3a API.** `useLoomSignal(init, {name?, native?})` returns a plain `Signal<T>`; `useLoomState` and `readonly()` are gone from the API, re-exports, `inert.js`, types, tests and the
bench Signals screen. `babel-plugin-loom-signals/`, its test and the `files` entry are deleted. `valueOf`/`toString` are removed; `Symbol.toPrimitive` throws in development
("Read `.value`, or call `useLoomValue(signal)` in render") and returns `NaN`/`''` in production (one shared function, no lookup; binding never uses it).
Render-read warning: `LoomHooks.js` installs a probe that reads React's hooks dispatcher (`__CLIENT_INTERNALS_...H`); while a component renders it is a real dispatcher, otherwise
null or the "context only" one whose hooks are all one throwing function (`useState === useReducer`). An untracked `.value` read in that state warns once per call site and names
`useLoomValue`. Chosen over a host-config flag because function components never reach the host config. Limit: a class component's render sees the context-only dispatcher and is not
detected (classes are not fold-eligible anyway). Types: `Signal<T>`/`ReadonlySignal<T>` are plain interfaces; `ReactNode` is extended through
`DO_NOT_USE_OR_YOU_WILL_BE_FIRED_EXPERIMENTAL_REACT_NODES` (`<Text>{count}</Text>` compiles); `bind(sig)` is typed `T` and returns the signal; `sig.toFixed()` and
`style={{opacity: sig}}` fail to compile (fixture `@ts-expect-error`s). The tsc message for the bare signal is TypeScript's own ("not assignable to AnimatableNumericValue"); it cannot be customised,
so the pointer to `bind` is in `bind`'s doc comment and in the docs. `<View opacity={sig}>` from the plan is not a React Native prop, so only `style` and `transform` are in the fixture.
3a.6: `LoomFoldEligibility.js` `foldBlocker(hooks, isClass)` / `isFoldEligible` is the rule as code (eligible hooks: Loom hooks, useRef, useContext, useMemo, useCallback, useId;
blocking: useState, useReducer, useSyncExternalStore, useTransition, useActionState, useOptimistic; class). The runtime does NOT call it yet: Phase 4 wires it to the actual fold. Until then
devtools report "can fold / not folded: uses useState" per component using Loom hooks (`fold:eligibility` events, from `fiber._debugHookTypes` minus the hooks Loom's own hooks make).

**3b native signals.** One list of paint-lane keys, `LoomSignalTable::paintKeys()`, read by `isConservativePaintOnlyPatch`: opacity, backgroundColor, transform, transformOrigin, tintColor, color,
shadowColor, shadowOpacity, shadowRadius, backfaceVisibility, borderColor and the per-side/start/end/block border colours. `zIndex` is excluded (it reorders siblings, which needs the
mounting diff); border widths and radii stay layout/off-lane. `paintPatchMayFlatten` now also treats an identity transform (empty, identity matrix, only identity ops), a transparent background
or shadow colour, and `opacity: 1`/null as "may drop the view", which sends the patch to the full commit (view-count parity). Any other key is accepted by the table and takes `setSignals`'
fallback (`patchProps` + native `commit()`); JS no longer gates keys (`loomSignalKeys` stays exposed, JS ignores it). JS processes the value like the commit buffer (`process` of the style/prop
attribute) and falls back to the JS binding only for keys the view config does not know, platform colours, functions and host objects (with a dev warning). **`signalValueFromJs` only
handled numbers and strings** (the plan assumed it converted anything): it now handles booleans, null and arrays/plain objects (`jsi::dynamicFromValue`). Text: a native signal child binds
the raw text leaf (key `"text"`, tag `+2`); `setSignals` calls `updateRawText` and one native commit (JS sends the JS string, so number formatting matches). Nested style signals bind the style key
(`style.transform[0].scale`), JS rebuilds that one value; nested bindings never go native (the table maps a whole signal value to a whole key). Lifetime: `clearContainer` on surface stop; tests
for StrictMode, Activity hide/show, portal, recycled row (real reconciler, `LoomSignalLifetime-test.js`). Errors: `subscribeBound` keeps the last value and reports a throwing computed once through
`console.error` with its name (note `readComputed` now links before it reads, so a computed that threw stays a dependency); effect-loop errors list the signals written by effects.
Headless end-to-end (`LoomHeadlessBindingTest`): the worker job that `loomSignalBind`/`loomSignalSet` submit, through to the host's applied props for a paint key (no layout op), a layout key (new
layout width) and text (new paragraph state). The JSI wrappers themselves (argument conversion) are not run there: the headless host has no JS runtime.
Perf follow-ups found by 3c: (1) bound JS commits now flush as a Normal-priority Scheduler task two microtask hops after the write, so a `setState` in the same tick (before or after) commits first and
one `loomCommit` carries both (`LoomBind.js` `scheduleBoundCommit`; the app's `scheduler` is the same module as the reconciler's, `integration/metro.js` resolves it for renderer files too);
(2) `loomSignalSetMany` applies every native signal written in a tick as one worker job and one native batch.

**3d devtools.** `LoomDevtools.js` (dev only, `__DEV__ ? require : null` at every caller; `tests/devtools-prod.test.js` runs Metro's inline and constant-folding plugins over every renderer source and asserts no
`require('./LoomDevtools')` survives with `__DEV__` false). Events: signal create/write (writer stack in verbose mode), computed run, effect run, binding create/dispose (JS or native, fallback reason),
`useLoomValue` re-renders, fold eligibility/shape/refusals, JS commits, snapshot capture/refusal/miss/mismatch/hydrate. Names: `{name}` or the call site. `useDebugValue` on every Loom hook. Warnings (once each):
render-body read (names the component a signal was passed to), native binding falling back to JS, capture refused for an unsafe prop, route disabled after mismatches. Native side: `loomSnapshotList`
(files with route, bytes, node count, environment, age, mismatches, disabled; last launch outcome and read/parse ms) and `loomSnapshotDelete`. `<LoomDevOverlay />` (Signals, Renders, Snapshots, Renderer tabs).

**3c results** (`apps/loom-bench-app/bench/results/signals-cost-*.jsonl`, report: `bench/signals-cost.js <file>`). Native probe windows around 150 writes (one per frame) per (case, arm).
Sony SO-01M (release `js` build, loom JS renderer), JS thread ms net of the idle frame loop / UI thread ms: leaf react 555/251, loom 195/274, native 62/265; siblings50 1328/275, 250/298, 62/300;
list200 2014/994, 222/833, 191/848; style 567/328, 236/310, 75/323; parent 697/316, 586/329, 489/371. iPhone XS Max (same build, launched with devicectl; the XCUITest driver timed out enabling automation):
leaf 123/101, 34/50, 16/16; siblings50 385/126, 49/58, 21/27; list200 1720/1310, 212/228, 217/212; style 112/86, 48/55, 32/31; parent 150/109, 120/114, 123/128.
Verdict: the Loom (JS commit) arm costs less JS time than React state in all 5 cases on both devices. UI thread: equal within run noise (Sony leaf/siblings +8-9%, which also appears between identical runs),
lower in list200/style. NOT passing: the `native` arm in `parent` costs +17% UI thread on both devices (a native set and React's commit are two native batches); and the single-run +8-9% UI ratios on the Sony are not proven noise.
Open: fold native sets into the next `loomCommit` buffer when one is pending. Infinix A B A B not run (not attached). iOS simulator not used. Run-to-run on the Sony drifts ~20% with heat.

**Verification (phase end).** `yarn test` 143 jest + 20 node; `validate` 226; `yarn test:cpp` 4/4 ctest; tsc fixture green; `check.sh android all` PASS (counts and pixels equal) on the Sony with the final build;
Debug build + Metro on the Sony: `LoomDevOverlay` on the Signals screen opens, lists signals/bindings, tabs work (found and fixed the default-name bug there). NOT verified: React Native DevTools panel (not built, see below),
the overlay on iOS, the production-bundle grep on a real Metro bundle (done as a Metro-plugin test instead).
**Not done:** the React Native DevTools panel (3d.4). Rozenite 2.8.0 exists (`@rozenite/middleware` + a plugin package with a Vite-built panel) and could consume `LoomDevtools` (`subscribe`, `listSignals`, `highlight`,
`nativeSnapshots`, `deleteSnapshot`, `disableSnapshot`), but needs a Metro wrapper and a GUI session I could not verify here. The event stream and API are the contract for it.
**Gotchas:** iOS device builds finish quickly after the first (ccache); `devicectl ... --console` with `-BenchSuite signals-cost` works when XCUITest cannot; the bench Debug APK id is `com.loombenchapp.jsdebug`
(assembleDebug with `-PbenchVariant=jsdebug`, Metro `--port 8082`, `adb reverse tcp:8081 tcp:8082`); `tsc` in the bench app cannot resolve `react-native/Libraries/Loom` (pre-existing).

### Phase 3, review follow-ups (coordinator items 1-8)
- DevTools panel (3d.4): Rozenite 2.8.0 works on RN 0.89 with one dev dependency. `react-native-loom` ships `dist/rozenite.json` + `dist/devtools/panel.html` (hand-written, no build step); `withLoom` wraps the Metro config with `withRozenite({enabled: true})` when `@rozenite/metro` resolves and the command is not `bundle`/`export` (NODE_ENV production or `LOOM_DEVTOOLS=0` also skip it). The app side is `LoomDevtoolsPanel.js` talking over the `rozenite` domain of RN's `__FUSEBOX_REACT_DEVTOOLS_DISPATCHER__` (no `@rozenite/plugin-bridge` needed). Verified on the Sony in a real React Native DevTools frontend (headless Chrome driven over CDP): Signals (values, dependency graph, bound views, write log), Renders, Snapshots, Renderer tabs render live data. Highlight needs the Components panel opened once (the React DevTools agent only exists then); with it open `showNativeHighlight` was emitted but no overlay was seen on the device screenshot: highlight is NOT confirmed. Snapshot delete/disable buttons not exercised (no snapshot files in the Debug run). The bench app lists `@rozenite/metro` as a devDependency; package-lock.json was not regenerated and the package is symlinked in node_modules (scratch install).
- Native-arm parent case: root cause confirmed as two native batches per tick (React commit + native set). Fix: native writes wait behind a queued React render (same scheduler hop as bound commits) and fold into the commit's buffer when the commit has ops (`foldNativeSets` from `resetAfterCommit`), text signals included. Sony parent native UI 330 vs react 330 (1.00x), was 1.17x.
- Leaf/siblings50 UI thread, Loom vs React on the Sony: A B A B (react, loom, react, loom) gave Loom +7%/+11% (leaf) and +12%/+5% (siblings50). A control that adds 3.5 ms of JS-thread load to the Loom arm lowered UI time 4-9%; the same arm spread 262-318 ms between passes. Same native ops in both arms (OP_TEXT on the raw text leaf), so the likely cause is CPU clock scaling (idle JS thread, lower clocks, more ms for equal cycles). NOT root-caused with a profile (no profileable build); not fixed.
- Measurement: BenchProbe (Android) `windowStart/windowStop` brackets the writes with `lb.window+/-` trace marks and reads `/proc/self/task/*/schedstat` per thread at both ends: mainMs = the main thread, jsMs = threads named mqt_v_js/mqt_js/JavaScript/loom-js, totalMs = every thread (so the Loom worker is in total only). iOS: `thread_info` per thread in BenchProbe.mm. Heap per bound view is now Hermes `js_allocatedBytes` after `gc()` (available in release) before/after mounting one arm, divided by bound views; `mountAllocPerBoundView` is the monotonic allocation over the same span.
- iOS device (XS Max) timing is bimodal: a fresh app sometimes idles at 0-1 ms main thread per 150 frames, sometimes at ~500 ms (3.4 ms/frame), with identical binaries. Runs in the second regime are not comparable and were discarded. Cause unknown; first-launch-after-install does not decide it. Do not trust iOS UI-thread numbers until this is understood.
- iOS simulator overlay/panel check: NOT done. A Debug bench build for the simulator needs more than the 12 GB free (two attempts stopped at the disk guard); the compat app's Debug simulator build was tried instead but its Metro on 8088 is a long-running process that did not pick up a temporary screen and I was not permitted to restart it. Temporary compat edits were reverted.
- Infinix A B A B: not run, device unavailable (not connected).
- Gotchas: after `loom materialize --force` repack JS with `bench/repack-js.sh`; new renderer files need an `overrides.json` entry or Metro cannot resolve them from `.loom`; `react-native start` needs an `Origin: http://localhost:<port>` header for CDP clients; iOS release runs via `devicectl --console -BenchSuite signals-cost` then `bench/ios-console-to-jsonl.py`; `CONFIGURATION=Debug SIMULATOR=1 bench/build-ios.sh js` builds a Debug simulator app (needs ~15 GB free).

## Phase 3, review follow-ups (second round)
- Dependency: @rozenite/metro 2.8.0 in root yarn.lock (a563245). Highlight fixed (3ea16ca); snapshots tab verified on the Sony.
- Item 4 (UI instructions, simpleperf stat, debuggable release build, A B A B, 6 s of writes): leaf react 269M/276M vs loom 272M/261M UI-thread instructions; siblings50 react 270M/271M vs loom 261M/282M. Equal within noise, cycles equal too: Loom does not execute more UI-thread instructions, so the earlier UI-time excess is not extra work. JS thread: loom 339-423M vs react 1.4G (leaf) and 5.2G (siblings50). Results: bench/results/signals-cost-instructions-sony-so01m-2026-11-26.jsonl; tool bench/signals-cost-instructions.js (11d5d14).
- Item 5 (retained heap, release): leaf loom first run 20176 -> 20136 B per bound view (mostly one-time module init: the second leaf run is 6160 B vs react 2088 B); list200 loom 3626 -> 3586 vs react 2422 B per row. Lean binding record and lazy observer sets (3ff5eca) saved little; the remainder is the extra Instance and TextInstance objects for LoomSignalText plus a signal (284 B) per row. Target (list200 <= React) NOT met.
- Item 6 (iPhone stock vs loom idle regimes): NOT done.
- Item 7: check.sh android all PASS on the final code.
