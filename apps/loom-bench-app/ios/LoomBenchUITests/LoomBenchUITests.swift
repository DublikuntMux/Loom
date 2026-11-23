import XCTest

/// The native touch driver for the iOS benchmark (the counterpart of the Android UIAutomator driver
/// in bench/lib/android.js). It launches the installed benchmark app cold, then serves the app's
/// touch requests: the app posts `{id, action, target, ...}` to the data server's /control/need, this
/// test polls them, performs the touch through XCUITest (real HID events, so the native probe sees a
/// UITouchPhaseBegan), and acknowledges through /control/ack. Nothing is synthesized in JS.
///
/// Configuration comes from the environment (xcodebuild passes TEST_RUNNER_<NAME> as <NAME>):
///   BENCH_SERVER  http://<mac>:<port> as the device reaches it
///   BENCH_BUNDLE  bundle id of the variant to launch
///   BENCH_SUITE   suite id (e.g. feed, busy:chat)
///   BENCH_NETWORK network profile name
///   BENCH_TIMEOUT seconds for the whole suite (default 240)
final class LoomBenchUITests: XCTestCase {
  private var server = ""

  override func setUp() {
    continueAfterFailure = true
  }

  /// Opens the inline-views screen and taps the inline `Pressable`; the counter in the surrounding
  /// text must become `Taps: 1`. Run directly (not through the suite driver):
  ///   TEST_RUNNER_BENCH_BUNDLE=<bundle> xcodebuild test -only-testing:LoomBenchUITests/LoomBenchUITests/testInlineTap
  func testInlineTap() throws {
    let env = ProcessInfo.processInfo.environment
    server = env["BENCH_SERVER"] ?? "http://localhost:8099"
    let bundle = env["BENCH_BUNDLE"] ?? "com.loombenchapp.bench.stock"
    let app = XCUIApplication(bundleIdentifier: bundle)
    app.launchArguments = ["-BenchScreen", "inline", "-BenchServer", server]
    app.launch()

    XCTAssertTrue(
      app.staticTexts["Inline views"].waitForExistence(timeout: 15),
      "inline screen did not launch")

    // Diagnostic: a normal, accessibility-exposed Pressable on the same screen must react to an
    // XCUITest tap. If this works, tap injection is fine and an inline child not reacting is a
    // renderer/touch-delivery difference, not a test-harness problem.
    let resize = app.buttons["Resize"].firstMatch
    for _ in 0..<6 where !resize.exists { app.swipeUp() }
    if resize.waitForExistence(timeout: 5) {
      resize.tap()
      XCTAssertTrue(
        app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "40 DIP")).firstMatch
          .waitForExistence(timeout: 5),
        "resize button did not react either: tap injection is broken")
    }

    // The tap row is below the fold, and iOS does not expose a control inside `Text` to accessibility,
    // so tap it by coordinate after scrolling to the bottom. The offset is the pill's centre on the
    // iPhone 17 Pro simulator in this layout.
    // Scroll to the tap row, then tap the pill between "Tap" and "here" using the row's own frame, so
    // the position follows the layout instead of a fixed screen coordinate.
    let row = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "Taps: 0")).firstMatch
    for _ in 0..<8 where !row.exists {
      app.swipeUp()
    }
    XCTAssertTrue(row.waitForExistence(timeout: 8), "tap row not found")
    row.coordinate(withNormalizedOffset: CGVector(dx: 0.11, dy: 0.5)).tap()

    // The row's text carries the counter; after tapping the pill it becomes "… Taps: 1".
    let updated = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "Taps: 1")).firstMatch
    XCTAssertTrue(updated.waitForExistence(timeout: 8), "inline tap did not update the counter")
  }

  /// The signals demo screen: display-only state must not re-render, a render-body read must, and
  /// the loomComponent row body must run once. Values are printed as `SIGNALS ...` for the report.
  ///   TEST_RUNNER_BENCH_BUNDLE=com.loombenchapp.bench.js xcodebuild test -only-testing:LoomBenchUITests/LoomBenchUITests/testSignals
  func testSignals() throws {
    let env = ProcessInfo.processInfo.environment
    server = env["BENCH_SERVER"] ?? "http://localhost:8099"
    let bundle = env["BENCH_BUNDLE"] ?? "com.loombenchapp.bench.js"
    let app = XCUIApplication(bundleIdentifier: bundle)
    app.launchArguments = ["-BenchScreen", "signals", "-BenchServer", server, "-LoomJsRenderer", "loom"]
    app.launch()
    XCTAssertTrue(app.staticTexts["Signals"].waitForExistence(timeout: 20), "signals screen did not launch")

    func element(_ id: String) -> XCUIElement {
      app.descendants(matching: .any).matching(identifier: id).firstMatch
    }
    func text(_ id: String) -> String {
      let node = element(id)
      _ = node.waitForExistence(timeout: 8)
      return node.label
    }

    let inc = element("inc")
    XCTAssertTrue(inc.waitForExistence(timeout: 8), "increment button missing")
    for _ in 0..<5 {
      inc.tap()
    }
    let count = text("count")
    let renders = text("renders")
    let doubled = text("doubled")
    let big = element("big").exists
    print("SIGNALS count=\(count) renders=\(renders) doubled=\(doubled) big=\(big)")

    let plainInc = element("plain-inc")
    XCTAssertTrue(plainInc.waitForExistence(timeout: 8), "plain increment missing")
    for _ in 0..<5 {
      plainInc.tap()
    }
    print("SIGNALS plain-count=\(text("plain-count")) plain-renders=\(text("plain-renders"))")

    // Bound style: the toggle runs, the swatch's opacity changes (screenshots compared by the harness).
    try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: NSTemporaryDirectory() + "signals-before.png"))
    element("fade-native-toggle").tap()
    element("fade-js-toggle").tap()
    try XCUIScreen.main.screenshot().pngRepresentation.write(to: URL(fileURLWithPath: NSTemporaryDirectory() + "signals-after.png"))

    // loomComponent: the row title updates, its body did not run again.
    element("row-toggle").tap()
    print("SIGNALS row-title=\(text("row-title")) row-runs=\(text("row-runs")) parent-renders=\(text("parent-renders"))")
  }

  /// One perf variant (A/B/C from BENCH_PERF): the screen drives 200 views for 5 s and the probe
  /// logs `frames`/`cpu` lines; the result is also on screen as `perf-result`.
  func testSignalsPerf() throws {
    let env = ProcessInfo.processInfo.environment
    server = env["BENCH_SERVER"] ?? "http://localhost:8099"
    let bundle = env["BENCH_BUNDLE"] ?? "com.loombenchapp.bench.js"
    let variant = env["BENCH_PERF"] ?? "B"
    let app = XCUIApplication(bundleIdentifier: bundle)
    app.launchArguments = [
      "-BenchScreen", "signals", "-BenchServer", server, "-BenchNetwork", variant,
      "-LoomJsRenderer", "loom",
    ]
    app.launch()
    let result = app.descendants(matching: .any).matching(identifier: "perf-result").firstMatch
    XCTAssertTrue(result.waitForExistence(timeout: 20), "perf card missing")
    let ready = NSPredicate(format: "label CONTAINS %@", "cpu label=signals-")
    expectation(for: ready, evaluatedWith: result)
    waitForExpectations(timeout: 25)
    print("PERF \(variant) \(result.label)")
  }

  func testRunSuite() throws {
    let env = ProcessInfo.processInfo.environment
    server = env["BENCH_SERVER"] ?? "http://localhost:8099"
    let bundle = env["BENCH_BUNDLE"] ?? "com.loombenchapp.bench.stock"
    let suite = env["BENCH_SUITE"] ?? "feed"
    let network = env["BENCH_NETWORK"] ?? "fast"
    let timeout = Double(env["BENCH_TIMEOUT"] ?? "240") ?? 240

    let app = XCUIApplication(bundleIdentifier: bundle)
    app.launchArguments = ["-BenchSuite", suite, "-BenchServer", server, "-BenchNetwork", network]
    app.launch()

    // The first launch of a freshly installed variant asks for local-network access (the data server
    // runs on the Mac); the `prime` run accepts it so later console-driven launches are not blocked.
    if suite == "prime" {
      let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
      for label in ["Allow", "OK"] {
        let button = springboard.alerts.buttons[label]
        if button.waitForExistence(timeout: 8) {
          button.tap()
          break
        }
      }
    }

    var after = 0
    let deadline = Date().addingTimeInterval(timeout)
    while Date() < deadline {
      guard let reply = get("/control/needs?after=\(after)") else { continue }
      for need in (reply["needs"] as? [[String: Any]]) ?? [] {
        let id = need["id"] as? Int ?? 0
        perform(app, need)
        post("/control/ack", ["id": id])
        after = max(after, id)
      }
      if (reply["done"] as? Bool) == true { return }
    }
    XCTFail("suite \(suite) did not finish in \(timeout) s")
  }

  // ---- touches ------------------------------------------------------------------------------

  private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement {
    let e = app.descendants(matching: .any).matching(identifier: id).firstMatch
    _ = e.waitForExistence(timeout: 5)
    return e
  }

  private func perform(_ app: XCUIApplication, _ need: [String: Any]) {
    let action = need["action"] as? String ?? ""
    let target = need["target"] as? String
    switch action {
    case "tap":
      if let t = target { element(app, t).tap() }
    case "longPress":
      if let t = target { element(app, t).press(forDuration: (need["ms"] as? Double ?? 600) / 1000) }
    case "fling":
      let count = need["count"] as? Int ?? 1
      let gap = need["gapMs"] as? Double ?? 600
      for i in 0..<count {
        if need["dir"] as? String == "up" { app.swipeUp(velocity: .fast) } else { app.swipeDown(velocity: .fast) }
        if i < count - 1 { usleep(UInt32(gap * 1000)) }
      }
    case "swipe":
      let dir = need["dir"] as? String ?? "up"
      let el = target.map { element(app, $0) }
      switch dir {
      case "up": el?.swipeUp() ?? app.swipeUp()
      case "down": el?.swipeDown() ?? app.swipeDown()
      case "left": el?.swipeLeft() ?? app.swipeLeft()
      default: el?.swipeRight() ?? app.swipeRight()
      }
    case "type":
      if let t = target { element(app, t).tap() }
      let delay = need["delayMs"] as? Double ?? 0
      for ch in (need["text"] as? String ?? "") {
        app.typeText(String(ch))
        if delay > 0 { usleep(UInt32(delay * 1000)) }
      }
    case "key":
      let count = need["count"] as? Int ?? 1
      let gap = need["gapMs"] as? Double ?? 0
      for i in 0..<count {
        switch need["key"] as? String {
        case "delete": app.typeText(XCUIKeyboardKey.delete.rawValue)
        case "enter": app.typeText("\n")
        default: goBack(app)
        }
        if i < count - 1 && gap > 0 { usleep(UInt32(gap * 1000)) }
      }
    default:
      XCTFail("unsupported action \(action)")
    }
  }

  // iOS has no back key: use the navigation bar's back button, else tap the top of the screen,
  // which is the backdrop of a bottom sheet (dismisses it).
  private func goBack(_ app: XCUIApplication) {
    let back = app.navigationBars.buttons.element(boundBy: 0)
    if back.exists && back.isHittable && back.identifier != "menu" {
      back.tap()
    } else {
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.06)).tap()
    }
  }

  // ---- server -------------------------------------------------------------------------------

  private func get(_ path: String) -> [String: Any]? {
    guard let url = URL(string: server + path) else { return nil }
    var out: [String: Any]?
    let sem = DispatchSemaphore(value: 0)
    var req = URLRequest(url: url)
    req.timeoutInterval = 30
    URLSession.shared.dataTask(with: req) { data, _, _ in
      if let data = data { out = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] }
      sem.signal()
    }.resume()
    sem.wait()
    return out
  }

  private func post(_ path: String, _ body: [String: Any]) {
    guard let url = URL(string: server + path) else { return }
    var req = URLRequest(url: url)
    req.httpMethod = "POST"
    req.httpBody = try? JSONSerialization.data(withJSONObject: body)
    let sem = DispatchSemaphore(value: 0)
    URLSession.shared.dataTask(with: req) { _, _, _ in sem.signal() }.resume()
    sem.wait()
  }
}
