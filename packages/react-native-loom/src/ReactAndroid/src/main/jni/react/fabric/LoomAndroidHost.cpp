/*
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

#include "LoomAndroidHost.h"

#include <folly/json.h>
#include <react/renderer/loom/core/LoomSnapshot.h>

#if LOOM_RENDERER

#include "FabricUIManagerBinding.h"

#include <android/log.h>
#include <fbjni/fbjni.h>
#include <react/renderer/runtimescheduler/LoomSettings.h>
#include <react/renderer/loom/host/LoomViewManagerNames.h>
#include <sys/syscall.h>
#include <sys/system_properties.h>
#include <unistd.h>
#include <climits>
#include <optional>
#include <condition_variable>
#include <cstdlib>
#include <mutex>
#include <pthread.h>
#include <thread>

namespace {

using facebook::react::LoomSettingId;
using facebook::react::LoomSettings;
using facebook::react::LoomSettingType;

// Text is left out of the prop diffs: one of its managers reads the stored
// props in updateState, which would then see only the last delta. LoomList's
// host takes them too: the list core patches its content size, map and offset
// while it scrolls, and each patch would otherwise set every prop it has again.
bool loomSendsPropDiffs(const std::string& name) {
  return name == "RCTView" || name == "RCTImageView" ||
      name == "RCTScrollView" || name == "AndroidHorizontalScrollView" ||
      name == "LoomListView";
}

void loomLogToLogcat(
    facebook::react::LoomLogLevel level,
    const char* tag,
    const char* message) {
  __android_log_print(
      level == facebook::react::LoomLogLevel::Warn ? ANDROID_LOG_WARN
                                                   : ANDROID_LOG_INFO,
      tag,
      "%s",
      message);
}

// `adb shell setprop debug.loom.<name> <value>`: a legacy override of a setting.
bool loomReadProperty(const char* name, LoomSettingType type, int& out) {
  char value[PROP_VALUE_MAX] = {};
  if (__system_property_get(name, value) <= 0) {
    return false;
  }
  out = type == LoomSettingType::Bool
      ? (value[0] == '1' || value[0] == 't' || value[0] == 'y' || value[0] == 'l' ? 1 : 0) // 'l' is "loom"
      : std::atoi(value);
  return true;
}

// The Java half of the jank reporter keeps its own copy of the two jank settings.
void loomPushJankSettings(LoomSettingId id, int) {
  if (id != LoomSettingId::JankReporter && id != LoomSettingId::JankBudgetMs) {
    return;
  }
  try {
    facebook::jni::ThreadScope scope;
    static auto cls = facebook::jni::findClassStatic(
        "com/facebook/react/common/JankReporterSupport");
    static auto configure = cls->getStaticMethod<void(jboolean, jint)>("configure");
    configure(
        cls,
        LoomSettings::enabled(LoomSettingId::JankReporter),
        LoomSettings::get(LoomSettingId::JankBudgetMs));
  } catch (...) {
  }
}

bool loomIsUIThread() {
  return static_cast<pid_t>(::syscall(SYS_gettid)) == ::getpid();
}

void loomWithWorkerScope(const std::function<void()>& body) {
  facebook::jni::ThreadScope::WithClassLoader([&body] { body(); });
}

// Loom: threads for the renderer's parallel text measurement
// (LoomPlatformTraits::parallelFor). Text is measured by Java (StaticLayout)
// through JNI, so each thread stays attached to the JVM, with the app's class
// loader, for its whole life. One job at a time; the calling thread works on it
// too.
class LoomTextPool {
 public:
  static LoomTextPool& shared() {
    static auto* pool = new LoomTextPool();
    return *pool;
  }

  void run(size_t count, const std::function<void(size_t)>& body) {
    std::lock_guard<std::mutex> serial(runMutex_);
    {
      std::lock_guard<std::mutex> lock(mutex_);
      body_ = &body;
      count_ = count;
      next_ = 0;
      pending_ = count;
      ++generation_;
    }
    wake_.notify_all();
    work();
    std::unique_lock<std::mutex> lock(mutex_);
    done_.wait(lock, [this] { return pending_ == 0; });
    body_ = nullptr;
  }

 private:
  LoomTextPool() {
    const unsigned cores = std::thread::hardware_concurrency();
    const unsigned threads = cores > 2 ? std::min(cores - 2, 5u) : 1u;
    for (unsigned index = 0; index < threads; ++index) {
      std::thread([this] {
        pthread_setname_np(pthread_self(), "loom.text");
        facebook::jni::ThreadScope::WithClassLoader([this] { loop(); });
      }).detach();
    }
  }

  void loop() {
    uint64_t seen = 0;
    for (;;) {
      {
        std::unique_lock<std::mutex> lock(mutex_);
        wake_.wait(lock, [&] { return generation_ != seen; });
        seen = generation_;
      }
      work();
    }
  }

  void work() {
    for (;;) {
      size_t index;
      const std::function<void(size_t)>* body;
      {
        std::lock_guard<std::mutex> lock(mutex_);
        if (body_ == nullptr || next_ >= count_) {
          return;
        }
        index = next_++;
        body = body_;
      }
      try {
        (*body)(index);
      } catch (...) {
        // That paragraph stays unmeasured; the real layout pass measures it.
      }
      std::lock_guard<std::mutex> lock(mutex_);
      if (--pending_ == 0) {
        done_.notify_all();
      }
    }
  }

  std::mutex runMutex_;
  std::mutex mutex_;
  std::condition_variable wake_;
  std::condition_variable done_;
  const std::function<void(size_t)>* body_{nullptr};
  size_t count_{0};
  size_t next_{0};
  size_t pending_{0};
  uint64_t generation_{0};
};

} // namespace

namespace facebook::react {

LoomPlatformTraits LoomAndroidHost::platformTraits() {
  LoomPlatformTraits traits;
  traits.components = loomViewManagerComponentTable();
  traits.sendsPropDiffs = loomSendsPropDiffs;
  traits.hasPreparedTextLayout = true;
  traits.paragraphHoistsAttachments = true;
  // PreparedLayoutTextView draws the prepared layout as built, at the width it was built for, so a
  // paragraph whose box changes without its text changing (a tab label whose tab is sized after
  // its siblings are measured) needs a new layout, as Fabric's paragraph state gives it.
  traits.republishTextStateOnResize = true;
  traits.liveScrollOffsetsOnAnyThread = true;
  traits.log = loomLogToLogcat;
  traits.isUIThread = loomIsUIThread;
  traits.withWorkerScope = loomWithWorkerScope;
  traits.parallelFor = [](size_t count, const std::function<void(size_t)>& body) {
    LoomTextPool::shared().run(count, body);
  };
  return traits;
}

void LoomAndroidHost::loadSettings(facebook::jni::alias_ref<jobject> javaUIManager) {
  // Built-in defaults, then the manifest's `<meta-data android:name="loom.<name>">`,
  // then the legacy `debug.loom.*` system properties. JavaScript writes come later.
  LoomSettings::configurePlatform(kLoomPlatformAndroid);
  LoomSettings::set(LoomSettingId::ProfileWorker, LOOM_PROFILE);
  constexpr int kAbsent = INT_MIN;
  for (size_t i = 0; i < LoomSettings::kCount; ++i) {
    const auto id = static_cast<LoomSettingId>(i);
    const auto& info = LoomSettings::info(id);
    if (info.readOnly || !LoomSettings::applies(id)) {
      continue;
    }
    try {
      static auto metaData = javaUIManager->getClass()->getMethod<jint(jstring, jint)>("loomMetaDataInt");
      const int configured = metaData(
          javaUIManager,
          facebook::jni::make_jstring(std::string("loom.") + info.name).get(),
          kAbsent);
      if (configured != kAbsent) {
        LoomSettings::set(id, configured);
      }
    } catch (...) {
    }
    int value = 0;
    if (info.androidProperty != nullptr && loomReadProperty(info.androidProperty, info.type, value)) {
      LoomSettings::set(id, value);
    }
  }
  LoomSettings::setChangeListener(loomPushJankSettings);
  loomPushJankSettings(LoomSettingId::JankReporter, 0);

  // First-screen snapshots: where to store them, the launch environment and the launch key. All
  // from the Java side in one call; anything unreadable leaves the store unconfigured (a miss).
  // `prefetchSnapshot` normally ran earlier; the store ignores a repeated preload for the same key.
  try {
    static auto snapshotConfig = javaUIManager->getClass()->getMethod<jstring()>("loomSnapshotConfig");
    auto config = snapshotConfig(javaUIManager);
    if (config != nullptr) {
      // Bundled snapshots are looked up only when the app turned snapshots on.
      applySnapshotConfig(config->toStdString(), LoomSettings::get(LoomSettingId::Snapshot) != 0);
    }
  } catch (...) {
    // No store: every load is a miss and a launch is normal.
  }
}

void LoomAndroidHost::applySnapshotConfig(const std::string& json, bool readBundled) {
  const auto parsed = folly::parseJson(json);
  auto& store = LoomSnapshotStore::shared();
  if (const auto* directory = parsed.get_ptr("directory"); directory != nullptr && directory->isString()) {
    store.setDirectory(directory->getString());
  }
  LoomSnapshotEnv env;
  if (const auto* value = parsed.get_ptr("appVersion"); value != nullptr && value->isString()) {
    env.appVersion = value->getString();
  }
  if (const auto* value = parsed.get_ptr("buildNumber"); value != nullptr && value->isString()) {
    env.buildNumber = value->getString();
  }
  if (const auto* value = parsed.get_ptr("scheme"); value != nullptr && value->isString()) {
    env.scheme = value->getString();
  }
  // An app that draws its own theme: one snapshot for light and dark. The manifest value arrives in
  // the config; the debug property overrides it (as for every setting).
  bool ignoreScheme = false;
  if (const auto* value = parsed.get_ptr("ignoreSystemScheme"); value != nullptr && value->isBool()) {
    ignoreScheme = value->getBool();
  }
  int property = 0;
  if (loomReadProperty("debug.loom.snapshot_ignore_system_scheme", LoomSettingType::Bool, property)) {
    ignoreScheme = property != 0;
  }
  if (ignoreScheme) {
    env.scheme.clear();
  }
  if (const auto* value = parsed.get_ptr("locale"); value != nullptr && value->isString()) {
    env.locale = value->getString();
  }
  if (const auto* value = parsed.get_ptr("fontScale"); value != nullptr && value->isNumber()) {
    env.fontScale = static_cast<float>(value->asDouble());
  }
  if (const auto* value = parsed.get_ptr("osVersion"); value != nullptr && value->isString()) {
    env.osVersion = value->getString();
  }
  if (const auto* value = parsed.get_ptr("width"); value != nullptr && value->isNumber()) {
    env.width = static_cast<float>(value->asDouble());
  }
  if (const auto* value = parsed.get_ptr("height"); value != nullptr && value->isNumber()) {
    env.height = static_cast<float>(value->asDouble());
  }
  store.setEnv(std::move(env));
  if (const auto* value = parsed.get_ptr("variant"); value != nullptr && value->isString()) {
    store.setVariant(value->getString()); // saved for the next launch too
    store.setNativeVariant(value->getString());
  }
  if (readBundled) {
    applyBundledSnapshots();
  }
  // `<LoomSnapshotSplash>`: Java draws the splash view (it hops to the UI thread). Resolved here, on a Java-created
  // thread, where the app's class loader finds the class.
  try {
    static auto splash = facebook::jni::findClassStatic("com/facebook/react/fabric/LoomSplash");
    static auto capture = splash->getStaticMethod<void(jint, jstring)>("capture");
    store.setSplashCapturer([](Tag tag, const folly::dynamic& animation) {
      try {
        facebook::jni::ThreadScope scope;
        capture(splash, static_cast<jint>(tag), facebook::jni::make_jstring(folly::toJson(animation)).get());
      } catch (...) {
        // Not drawn: the next normal launch tries again.
      }
    });
  } catch (...) {
    // No splash support in this build.
  }
  if (const auto* value = parsed.get_ptr("launchKey"); value != nullptr && value->isString()) {
    store.setLaunchKey(value->getString());
  }
  // Read+parse off the critical path: the replay takes this instead of loading synchronously.
  store.preload(store.launchKey());
}

// The snapshots the build ships live in the APK's assets (`loom-snapshots/`); the store selects one
// and asks Java to read it, so the selection rules stay in one place (the store).
void LoomAndroidHost::applyBundledSnapshots() {
  try {
    // Resolved here, on a Java-created thread: the store reads files from its own preload thread, and a
    // plain native thread cannot find an app class by name.
    static auto cls = facebook::jni::findClassStatic("com/facebook/react/fabric/LoomSnapshotEvents");
    static auto method = cls->getStaticMethod<jstring(jstring)>("readBundledSnapshot");
    const auto read = [](const std::string& file) -> std::optional<std::string> {
      try {
        facebook::jni::ThreadScope scope; // the preload runs on a plain thread
        auto text = method(cls, facebook::jni::make_jstring(file).get());
        if (text == nullptr) {
          return std::nullopt;
        }
        return text->toStdString();
      } catch (...) {
        return std::nullopt;
      }
    };
    if (const auto manifest = read("manifest.json")) {
      LoomSnapshotStore::shared().setBundledManifest(*manifest, read);
    }
  } catch (...) {
    // No bundled snapshots: a normal launch.
  }
}

void LoomAndroidHost::prefetchSnapshot(const std::string& json, int manifestSnapshot) {
  // Before any renderer or settings load: the setting's manifest and property overrides are read here
  // the way `loadSettings` reads them, so a launch with snapshots off pays nothing.
  bool enabled = manifestSnapshot != INT_MIN && manifestSnapshot != 0;
  int property = 0;
  if (loomReadProperty("debug.loom.snapshot", LoomSettingType::Bool, property)) {
    enabled = property != 0;
  }
  if (!enabled) {
    return;
  }
  try {
    applySnapshotConfig(json, true);
  } catch (...) {
    // A launch without a prefetch loads normally.
  }
}

void LoomAndroidHost::warmTextAtInstall(jni::alias_ref<jobject> javaUIManager) {
  if (javaUIManager == nullptr) {
    return;
  }
  try {
    static auto warm = javaUIManager->getClass()->getMethod<void()>("loomWarmText");
    warm(javaUIManager);
  } catch (...) {
    // An older Java side: no warm-up.
  }
}

void LoomAndroidHost::warmUpTextPool() {
  LoomTextPool::shared();
}

LoomAndroidTextServices::LoomAndroidTextServices(
    FabricUIManagerBinding* binding,
    std::shared_ptr<const ContextContainer> contextContainer)
    : LoomTextLayoutManagerServices(std::move(contextContainer), nullptr, false),
      binding_(binding) {}

void LoomAndroidTextServices::invalidate() {
  binding_.store(nullptr);
}

std::optional<Size> LoomAndroidTextServices::measureText(
    SurfaceId surfaceId,
    const AttributedString& attributedString,
    const ParagraphAttributes& paragraphAttributes,
    const Size& minimumSize,
    const Size& maximumSize) {
  auto* binding = binding_.load();
  return binding == nullptr
      ? std::nullopt
      : binding->loomMeasureText(
            surfaceId, attributedString, paragraphAttributes, minimumSize, maximumSize);
}

std::optional<Size> LoomAndroidTextServices::measureTextWithAttachments(
    SurfaceId surfaceId,
    const AttributedString& attributedString,
    const ParagraphAttributes& paragraphAttributes,
    const Size& minimumSize,
    const Size& maximumSize,
    LoomTextAttachments& outAttachments) {
  outAttachments = nullptr;
  return measureText(
      surfaceId, attributedString, paragraphAttributes, minimumSize, maximumSize);
}

bool LoomAndroidTextServices::canMeasureOnWorker() {
  auto* binding = binding_.load();
  return binding != nullptr && binding->loomCanMeasureTextOnWorker();
}

LoomTextMeasurement LoomAndroidTextServices::prepareText(
    SurfaceId surfaceId,
    const AttributedString& attributedString,
    const ParagraphAttributes& paragraphAttributes,
    const Size& minimumSize,
    const Size& maximumSize) {
  auto* binding = binding_.load();
  return binding == nullptr
      ? LoomTextMeasurement{}
      : binding->loomPrepareText(
            surfaceId, attributedString, paragraphAttributes, minimumSize, maximumSize);
}

LoomTextMeasurement LoomAndroidTextServices::prepareTextForMount(
    SurfaceId surfaceId,
    const AttributedString& attributedString,
    const ParagraphAttributes& paragraphAttributes,
    const Size& minimumSize,
    const Size& maximumSize) {
  auto* binding = binding_.load();
  return binding == nullptr
      ? LoomTextMeasurement{}
      : binding->loomPrepareTextForMount(
            surfaceId, attributedString, paragraphAttributes, minimumSize, maximumSize);
}

LoomAndroidHost::LoomAndroidHost(
    FabricUIManagerBinding* binding,
    std::shared_ptr<const ContextContainer> contextContainer)
    : binding_(binding), text_(binding, std::move(contextContainer)) {}

void LoomAndroidHost::invalidate() {
  binding_.store(nullptr);
  text_.invalidate();
}

std::function<void(std::function<void()>)> LoomAndroidHost::uiExecutor() {
  auto* binding = binding_.load();
  return binding == nullptr ? nullptr : binding->loomGetUIExecutor();
}

#define LOOM_ANDROID_FORWARD(call)       \
  if (auto* binding = binding_.load()) { \
    binding->call;                       \
  }

void LoomAndroidHost::applyBatch(SurfaceId surfaceId, LoomMountBatch batch) {
  LOOM_ANDROID_FORWARD(loomApplyBatch(surfaceId, std::move(batch)))
}

void LoomAndroidHost::failSurface(SurfaceId surfaceId, const std::string& reason) {
  LOOM_ANDROID_FORWARD(loomFailSurface(surfaceId, reason))
}

void LoomAndroidHost::updateViewProps(Tag tag, const LoomProps& props) {
  LOOM_ANDROID_FORWARD(loomUpdateViewProps({{tag, props}}))
}

void LoomAndroidHost::updateViewPropsBatch(const std::vector<std::pair<Tag, LoomProps>>& updates) {
  LOOM_ANDROID_FORWARD(loomUpdateViewProps(updates))
}

void LoomAndroidHost::registerEventTarget(
    SurfaceId surfaceId,
    Tag tag,
    InstanceHandle::Shared instanceHandle) {
  LOOM_ANDROID_FORWARD(loomRegisterEventTarget(surfaceId, tag, std::move(instanceHandle)))
}

void LoomAndroidHost::unregisterEventTarget(SurfaceId surfaceId, Tag tag) {
  LOOM_ANDROID_FORWARD(loomUnregisterEventTarget(surfaceId, tag))
}

void LoomAndroidHost::dispatchEvent(
    SurfaceId surfaceId,
    Tag tag,
    const std::string& eventName,
    folly::dynamic payload,
    RawEvent::Category category,
    bool unique) {
  LOOM_ANDROID_FORWARD(
      loomDispatchEvent(surfaceId, tag, eventName, std::move(payload), category, unique))
}

void LoomAndroidHost::updateComponentState(
    SurfaceId surfaceId,
    Tag tag,
    const std::shared_ptr<const State>& state) {
  LOOM_ANDROID_FORWARD(loomUpdateComponentState(surfaceId, tag, state))
}

void LoomAndroidHost::updateTextState(const LoomTextStateUpdate& update) {
  LOOM_ANDROID_FORWARD(loomUpdateState(update))
}

void LoomAndroidHost::dispatchCommand(
    SurfaceId surfaceId,
    Tag tag,
    const std::string& commandName,
    const folly::dynamic& args) {
  LOOM_ANDROID_FORWARD(loomDispatchCommand(surfaceId, tag, commandName, args))
}

void LoomAndroidHost::sendAccessibilityEvent(
    SurfaceId surfaceId,
    Tag tag,
    const std::string& eventType) {
  LOOM_ANDROID_FORWARD(loomSendAccessibilityEvent(surfaceId, tag, eventType))
}

void LoomAndroidHost::setIsJSResponder(
    SurfaceId surfaceId,
    Tag tag,
    bool isJSResponder,
    bool blockNativeResponder) {
  LOOM_ANDROID_FORWARD(
      loomSetIsJSResponder(surfaceId, tag, isJSResponder, blockNativeResponder))
}

#undef LOOM_ANDROID_FORWARD

size_t LoomAndroidHost::pooledViewCount() {
  static auto cls = facebook::jni::findClassStatic("com/facebook/react/uimanager/ViewManager");
  static auto count = cls->getStaticMethod<jint()>("loomPooledViews");
  return static_cast<size_t>(std::max<jint>(0, count(cls)));
}

std::pair<float, float> LoomAndroidHost::getScrollOffset(SurfaceId surfaceId, Tag tag) {
  auto* binding = binding_.load();
  return binding == nullptr ? std::pair<float, float>{0, 0}
                            : binding->loomGetScrollOffset(surfaceId, tag);
}

LoomLiveReads LoomAndroidHost::getLiveReads(
    SurfaceId surfaceId,
    const std::vector<Tag>& scrollTags,
    Tag locationTag) {
  auto* binding = binding_.load();
  if (binding == nullptr) {
    LoomLiveReads reads;
    reads.scrollOffsets.assign(scrollTags.size(), {0, 0});
    return reads;
  }
  return binding->loomGetLiveReads(surfaceId, scrollTags, locationTag);
}

std::optional<std::pair<float, float>> LoomAndroidHost::getViewLocationInSurface(
    SurfaceId surfaceId,
    Tag tag) {
  auto* binding = binding_.load();
  return binding == nullptr ? std::nullopt
                            : binding->loomGetViewLocationInSurface(surfaceId, tag);
}

} // namespace facebook::react

#endif // LOOM_RENDERER
