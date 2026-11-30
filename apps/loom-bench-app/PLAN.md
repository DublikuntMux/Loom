# Real-world benchmark app: implementation plan

Status: plan, not started. A subagent is expected to implement it phase by phase and report back
after each phase.

## Why

`apps/loom-test-app/bench` measures synthetic React Native core workloads (300-cell re-render
bursts, plain lists, taps, animations). Loom wins those by a wide margin because they exercise
exactly what Loom optimizes: commit, diff and mount throughput. Notesnook, a real app, showed
regressions the suite never saw:

| Found in Notesnook | Why the synthetic suite missed it |
|---|---|
| `measure` from layout effects (react-navigation `useFrameSize`, LegendList) blocking JS on the UI thread (`worker_->synchronize()`), tens of ms at startup | No library calls `measure` |
| Main-thread work of third-party native code interleaved with Loom's apply (worklets UI-runtime setup ~50-80 ms, react-native-screens `didMoveToWindow`, WebView) | No third-party native libraries |
| Slow paths only real libraries trigger: LegendList collecting every row's `measure` in one layout effect, gesture-handler detectors around rows, hidden (`display: none`) panes mounted at launch | Core components only |
| Startup composed of real work: module evaluation (~155 ms on Android), data loading, splash hide, first navigation layout | Startup is a trivial screen |
| Loom main-thread mode slower than Fabric at launch (iOS first frame +74 ms, Android +36 ms) while the suite showed Loom ahead | The synthetic launch hides it |

The new app must look and behave like the apps that decide which renderer is faster: it fetches
data, renders complex screens, navigates, lists thousands of rows, chats, edits, animates. It
measures what a user feels on every one of those screens. It is a performance benchmark only:
finding functional bugs is not its job (the differential harness and app testing cover those).

## Ground rules (from the project owner; do not deviate)

- Loom must beat Fabric. The app exists to find where it does not; never tune a workload to
  make Loom look good.
- Compatibility is judged against the whole React Native ecosystem: popular libraries at pinned
  versions, unmodified, used the way their docs show.
- Release builds only, installed the way a store installs them (baseline profile, speed-profile
  AOT on Android, as `apps/loom-test-app/bench/run.js` does).
- Every launch is cold (fresh process; on Android `am start -S -W` and check
  `LaunchState: COLD`).
- Compare builds back to back, alternating (A B A B ...); phones drift 15-20% with heat. Never
  compare runs from different sessions without re-running the reference.
- Medians and ranges; call something faster only when the ranges do not overlap.
- No CI, no workflow dispatch. Everything runs locally against attached devices.
- Commit only when asked; single-line Conventional Commit subject, no body.
- Never use Aqsa's iPhone. iOS device: Ammar's iPhone (XS Max, UDID
  00008020-001D158E02EA002E), personal team NRMH46S5JU.
- Temporary files go to the session scratchpad; results go to `.local/bench/real-world/` (repo
  root).

## Existing pieces to reuse (read these first)

- `apps/loom-test-app/bench/build.sh` and `build-ios.sh`: how Fabric ("stock") and Loom
  variants are built from one app (`LOOM_BENCH_STOCK=1`, `-Ploom.renderer`, `-Ploom.js`,
  `-Ploom.compileFromSource`; iOS via podspec env and one bundle id per variant).
- `apps/loom-test-app/bench/run.js` and `run-ios.js`: alternating runner, store-like install,
  result JSONL, markdown tables. `BenchProbe.kt` and the iOS `BenchProbe`: native probes.
- `apps/loom-compat-app/package.json`: the library set already resolved against React Native
  0.89.0-rc.0 and Loom. Copy these versions.
- Notesnook startup marks (pattern to copy, not the code): native marks for "content in window",
  "content drawn" (onDraw of the first content view) and "frame committed"; on iOS a present
  mark after `[CATransaction flush]`. Display-link "displayed" marks were misleading on both
  platforms; draw/commit marks were reliable. JS marks only as secondary information.
- `website/benchmarks.md`: the published tables; the new suite eventually replaces the
  synthetic sections.

## Deliverables

1. `apps/loom-bench-app/`: a React Native 0.89.0-rc.0 app depending on `react-native-loom`
   (`file:../../packages/react-native-loom`) and the library set below.
2. `apps/loom-bench-app/server/`: a local data server (Node, no external services).
3. `apps/loom-bench-app/bench/`: build scripts (Android, iOS), one runner for both platforms, a
   report generator, and a README with exact commands.
4. Results under `.local/bench/real-world/` as JSONL, one line per (round, variant, suite,
   screen, metric), with build, settings and server-profile metadata.
5. A validation report (phase 2) showing the suite reproduces the known Notesnook performance
   findings.

## Libraries (pin to the versions in `apps/loom-compat-app/package.json`)

Navigation: @react-navigation/native, native-stack, bottom-tabs, drawer, material-top-tabs (with
react-native-pager-view), react-native-screens, react-native-safe-area-context.
Animation and gestures: react-native-reanimated + react-native-worklets,
react-native-gesture-handler, @gorhom/bottom-sheet, lottie-react-native.
Lists: @shopify/flash-list, @legendapp/list, core FlatList / SectionList / ScrollView.
Rendering: react-native-svg, @shopify/react-native-skia, react-native-linear-gradient, an image
library with caching (react-native-nitro-image or expo-image if it resolves; else core Image),
react-native-video, react-native-maps (optional; skip if it needs keys).
Input: react-native-keyboard-controller, @react-native-community/datetimepicker, slider.
Content: react-native-webview, a markdown renderer that maps to native Text.
Data: a fetch client with a cache (TanStack Query), MMKV for persisted state, SQLite for the
offline store (op-sqlite or quick-sqlite), WebSocket (built in).
State: one of Zustand or Redux Toolkit (pick one; real apps use them and they shape re-render
patterns).

### Use the libraries the way real apps do (Notesnook is the model)

Not a barebones app with libraries installed: every screen is built on them, the way Notesnook
(where the regressions were caught) is. Concretely:

- **Navigation:** the whole app is a react-navigation tree (drawer > bottom tabs > native-stack
  per tab, top tabs inside `profile`), with headers, `useFrameSize`/`useHeaderHeight`,
  focus effects that fetch data, and native-stack transitions everywhere. Screens are never
  rendered outside the navigator.
- **Reanimated + worklets:** shared values and `useAnimatedStyle` on headers, tab indicators and
  list rows; layout animations (entering/exiting) on list inserts; scroll handlers driving the
  collapsing header; `scheduleOnUI` / `runOnJS` calls at startup and in gestures, so the UI
  runtime is created during launch as in Notesnook.
- **Gesture-handler (v3 API):** gesture detectors on rows (pan to swipe, long-press to open the
  sheet), on the bottom sheet, on carousels and on the editor toolbar; the detectors wrap real
  content, as in Notesnook.
- **Screens, safe area, keyboard controller, bottom sheet, WebView, MMKV, SQLite, SVG, Skia,
  Lottie, LegendList and FlashList** all on their real code paths (sheet opened from a
  long-press, WebView inside the editor, MMKV read at startup before the first render, SQLite
  queried for the offline notes list, LegendList rows that `measure` in layout effects).
- Libraries keep their default configuration unless their docs tell apps to change it.
- If a library cannot be built under Loom or Fabric, note it in the report and leave its screen
  out of that variant's results; do not drop it silently.

## Local data server (`apps/loom-bench-app/server/`)

A Node server (plain `http` + `ws`, no framework required) that every variant talks to:

- Deterministic data from a fixed PRNG seed: users, feed posts (text 20-2,000 chars, mixed
  scripts incl. RTL and emoji, 0-4 images each, link previews, reactions), comments, chat
  threads and messages, products with variants, notifications, a large document for the
  reader/editor, map pins, a calendar.
- REST endpoints with cursor pagination (`/feed?cursor=&limit=`), item detail, search
  (`/search?q=`, server-side filtering with realistic latency), mutations (like, send, edit).
- WebSocket channel for chat and live updates: typing indicators, incoming messages at a
  configurable rate, presence, counters that tick.
- Images and video served from bundled assets at several sizes, with `Cache-Control`, so the
  image libraries' caches behave as in production.
- Network profiles applied per request: `fast` (5 ms), `wifi` (40 ms ± 15), `3g` (300 ms ± 100,
  limited bandwidth), and `offline` (fails). Fixed seed for jitter so runs are reproducible.
  The active profile is recorded in every result line.
- Reachability: Android via `adb reverse tcp:<port> tcp:<port>`; iOS via the Mac's LAN address
  (the runner passes it to the app as a launch argument). The app shows a clear error screen if
  the server is unreachable, and the runner fails fast.
- A `/control` endpoint the runner uses to reset state between runs (same data, same order
  every run) and to trigger server-side events at scripted times.

## App structure

A product-style shell like the apps that matter: splash screen hidden from a JS effect once the
first data arrives; a drawer (sidebar) with three tab panes rendered with `display: none` for the
hidden ones (the Notesnook sidebar pattern); bottom tabs (Feed, Chats, Shop, Notes, Profile);
a native-stack per tab; theme provider (light/dark switch at runtime); top-level gesture-handler
root; safe-area provider; Reanimated for headers, tab indicators and shared transitions;
TanStack Query for fetching; MMKV for persisted session and settings; SQLite for the offline
store.

### Screens (each has a stable id, a deep link, and a "ready" condition)

| id | Screen | What it stresses |
|---|---|---|
| `home` | Feed (FlashList): cards with avatar, text, image grid, link preview, reaction bar, video placeholder | Heterogeneous rows, images, pagination, measure in layout effects |
| `home-legend` | The same feed on LegendList | LegendList's measure batching contract |
| `feed-detail` | Post detail with nested comment tree (deep nesting), markdown body | Deep trees, Text-heavy layout |
| `chats` | Chat list with unread badges, presence, swipe-to-archive rows | Swipeable rows, live updates |
| `chat-thread` | Inverted message list, bubbles, attachments, typing indicator, composer with keyboard controller | Inverted lists, keyboard, WebSocket bursts |
| `shop` | Product grid (2-3 columns), filters bar, sticky headers (SectionList) | Grids, sticky headers |
| `product` | Product page: image carousel (pager), variant pickers, accordion sections, reviews | Pager, mount/unmount of sections |
| `search` | Search-as-you-type over 5,000 items (server + local filtering), recent searches | Re-render per keystroke, transitions |
| `notes` | Notes list with sidebar tabs (`display: none`), multi-select mode | Hidden panes, hit testing after switches |
| `editor` | Rich editor: TextInput + toolbar + WebView preview; long document | Typing latency, WebView mount |
| `reader` | Long article (5,000+ words), images, code blocks; jump to heading | Huge Text layout, scroll-to |
| `dashboard` | Charts (Skia and SVG), counters ticking from the WebSocket, gradient cards | Graphics libraries, frequent small updates |
| `calendar` | Month grid (42 cells x nested events), week strip, time grid | Many small views, absolute layout, zIndex |
| `settings` | 80 rows: switches, sliders, pickers, sections; dark-mode toggle that re-themes the app | Wide shallow trees, global re-render |
| `profile` | Collapsing header (Reanimated scroll handler), top tabs (posts/media/likes) with lists | Scroll-driven animation, nested lists in pager |
| `media` | Masonry image grid, video player screen | Image decode/recycling, native video view |
| `sheets` | Long-press on a row opens a bottom sheet; Modal; action sheet; toasts | Long-press to sheet open latency, gesture frames, modal mount |
| `onboarding` | Lottie animations, paged intro, shared transitions | Animation libraries |
| `map` (optional) | Map with 300 markers and a bottom sheet list | Third-party heavy native view |
| `stress-mount` | Navigates to a screen that mounts 3,000 views at once, then unmounts | Raw mount/unmount, memory |

### Launching any screen directly (per-screen TTI)

Every screen can be the first thing the app shows:

- Deep link `loombench://screen/<id>?params` (Android intent extra `screen` as a fallback, like
  the current harness; iOS launch argument `-BenchScreen <id>`). The app boots its normal
  providers (fonts, theme, query client, MMKV, server connection), then resets navigation so
  the requested screen is the initial route of its stack, with its real parents (tabs, drawer)
  around it. No shortcuts: the screen is built exactly as when navigated to.
- Each screen declares its "ready" condition: the data it needs is loaded and the first
  meaningful content is laid out (e.g. `home`: first 5 cards with images decoded; `chat-thread`:
  last 20 messages; `reader`: first viewport of text). Ready is signalled by a native mark on
  the view that holds that content (draw/commit mark), not by a JS effect.
- TTI metrics per screen, measured cold: process start to `content drawn` and to `frame
  committed`; plus warm variants (app already running, navigate to the screen) for navigation
  TTI.

### Suites (what the runner launches)

A suite is a named list of steps run in one launch (or one per launch, for TTI). The runner
starts a suite by deep link: `loombench://suite/<id>`. Built-in suites:

| Suite | Steps |
|---|---|
| `tti` | Cold launch into every screen in turn (one cold launch per screen per round) |
| `tti:<screen>` | Cold launch into one screen; `tti:home,chat-thread,...` for a subset |
| `nav-tti` | From `home`, navigate to each screen and back (warm), measuring time to ready |
| `feed` | Scroll the feed: 5 flings, paginate 10 pages from the server, jump to item 1,500 and back to top, pull-to-refresh |
| `chat` | Open a thread, receive 200 messages at 10/s from the server, send 20 with the keyboard up, scroll back through history (pagination upwards) |
| `search` | Type 3 queries (12 chars each, 1 key per 120 ms), open a result, go back |
| `shop` | Browse the grid, apply filters (re-render), open 5 products, swipe their carousels |
| `notes` | Open sidebar, switch the three hidden tabs twice, tap a row in each, multi-select 20 rows |
| `editor` | Type 500 characters, toggle preview (WebView), undo 50 times |
| `reader` | Open the long article, jump to 5 headings, scroll to the end |
| `sheets` | Long-press 10 rows to open the sheet, drag it, close; open/close a Modal 10 times |
| `dashboard` | Run for 20 s with counters ticking every 100 ms and charts updating every second |
| `theme` | Toggle dark mode 10 times on `settings` and on `home` |
| `stress` | `stress-mount` x5, `calendar` month switching x12 |
| `busy:<suite>` | Any suite with a CPU-bound JS task every 50 ms (separates JS-thread and main-thread modes) |
| `soak` | All suites back to back for 10 minutes; memory and frame metrics over time |

Each step is a declarative record (`{ action, target, params, measure }`) in
`src/suites/*.ts`, so new suites need no runner changes. Steps that need real touch input are
executed by the native driver (below); the app only reports progress and results.

### Metrics (native; JS timestamps only as secondary information)

- **TTI** (per screen): process start to content drawn and to frame committed (cold); tap to
  content drawn (navigation).
- **Input to frame**: native input event time (MotionEvent / UITouch) to the first committed
  frame that reflects it (a marker change in the target view).
- **Frames**: Android `Window.OnFrameMetricsAvailableListener` (duration, missed vsync); iOS
  hitch time ratio from `CADisplayLink` timestamps and commit marks.
- **Blocked time**: time the JS thread and the main thread wait on each other. Loom's trace
  sections (`LoomSync`, `LoomAwaitApplied`, `LoomAwaitComputed`) and Fabric's systrace sections
  on Android via a Perfetto config; signposts on iOS.
- **Lists**: blank area / blank cells (list libraries' callbacks where available, otherwise
  sampled), time for a jump to land on target.
- **Network-to-screen**: response received (native networking timestamp) to rows drawn.
- **Resources**: CPU per thread (`/proc/<pid>/task/*/stat`; iOS `task_info`), memory (PSS,
  native heap; iOS phys_footprint) at fixed checkpoints and over `soak`.

### Valid runs

The suite measures performance only. It does not assert behavior, compare screenshots or hunt
for bugs. A run is only discarded as invalid (and re-run, and listed in the report) when it
cannot produce a measurement: the app crashed or hung, a screen never reached its ready
condition within the timeout, the launch was not cold, or the server was unreachable.

## Variants

As in the existing harness: `stock` (Fabric), `js` (Loom, JS on its own thread), `on` (Loom, JS
on the main thread). Loom variants use the shipping defaults (computeAhead and presentFirst on,
compile-time options off). Extra variants (one setting changed) are built only on request.

## Runner

`node bench/run.js --platform android|ios --device <id> --variants stock,js,on
--suites tti,feed,chat --network wifi --rounds N`:

- Starts the local server (or attaches to a running one), sets the network profile, resets
  server state before every launch.
- Installs each variant store-like once per session (Android: baseline profile +
  `cmd package compile -m speed-profile`; iOS: Release, dev-signed).
- For each round, runs every suite for every variant in an order rotated each round; TTI suites
  are one cold launch per (screen, variant).
- Native input: Android UIAutomator instrumentation (taps, long-press, flings, typing) with
  `adb shell input` as a fallback; iOS an XCUITest target (`xcodebuild test-without-building`)
  that drives the steps by accessibility id. No JS-side event synthesis (it bypasses the touch
  path being measured).
- Collects marks and results from logcat / the device console (`[bench] mark <name> <ns>`,
  `[bench] result {...}`), plus Perfetto traces on request (`--trace`).
- Writes JSONL to `.local/bench/real-world/<device>-<date>.jsonl`: git commit, variant, Loom
  settings snapshot, device, network profile, round, suite, screen, metric, value, and whether
  the run was valid.
- `node bench/report.js <jsonl> [--baseline <jsonl>]`: medians, ranges and verdicts per metric
  (faster / slower / within noise, by non-overlapping ranges), regressions over 5% against the
  baseline flagged, and the count of invalid runs per cell.

## Phases (report back after each)

1. **Infrastructure.** Server with seed data, endpoints, WebSocket and network profiles; app
   shell (providers, navigation tree, deep links for screens and suites); native marks on both
   platforms; build scripts for the three variants; runner with `tti:home`; JSONL and report.
   Acceptance: `tti:home` runs end to end on an Android phone and the XS Max for all variants,
   6 alternating cold rounds, every run cold, server reset between runs.
2. **The Notesnook findings.** Screens `home`, `home-legend`, `notes` and `sheets`, with the
   `tti`, `feed`, `notes` and `sheets` suites. Validate against the performance findings from
   Notesnook: the suite must show the main-thread-mode startup gap against Fabric (iOS and
   Android), the JS thread blocked in `measure` during startup, and the effect of `computeAhead`
   and `presentFirst` (build variants with each off, on request). If one does not reproduce,
   fix the workload before going further. Acceptance: a report listing each finding and the run
   that shows it.
3. **Breadth.** All remaining screens and suites, `nav-tti`, `busy:*`, network profiles, and
   the device matrix (Infinix X6516
   armeabi-v7a over wireless adb, Sony SO-01M, XS Max).
4. **Adoption.** README with exact commands, a baseline JSONL under `.local/bench/` (not
   committed unless asked), the `soak` suite, and a proposal for replacing the synthetic tables
   in `website/benchmarks.md`. The synthetic suite in `apps/loom-test-app/bench` stays as the
   core throughput micro-benchmark.

## Out of scope

- Changing Loom or React Native code to improve numbers (report findings instead).
- External network services, CI, cloud devices.
- Committing anything without an explicit request.

## Open decisions (defaults chosen; the owner may override)

- Library set: as listed (default). Maps only if they run without API keys.
- Input driver: native (UIAutomator / XCUITest) by default; Maestro may be used for authoring
  but its timings are not used.
- State library: Zustand (default) unless the owner prefers Redux Toolkit.
- The old synthetic suite stays as a micro-benchmark (default).
