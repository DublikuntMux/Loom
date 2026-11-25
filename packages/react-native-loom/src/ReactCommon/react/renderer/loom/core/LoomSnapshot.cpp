/* Copyright (c) Meta Platforms, Inc. and affiliates. */

#include "LoomSnapshot.h"

#if LOOM_RENDERER

#include <algorithm>
#include <chrono>
#include <thread>
#include <cmath>
#include <cstdio>
#include <fstream>
#include <sstream>

#include <folly/json.h>
#include <glog/logging.h>

#include "LoomMarks.h"

namespace facebook::react {

namespace {

int64_t nowMs() {
  return std::chrono::duration_cast<std::chrono::milliseconds>(
             std::chrono::system_clock::now().time_since_epoch())
      .count();
}

uint32_t hashAppend(uint32_t hash, const std::string& text) {
  for (const char c : text) {
    hash ^= static_cast<uint8_t>(c);
    hash *= 16777619u; // FNV-1a, 32 bit
  }
  return hash;
}

std::string hexHash(uint32_t hash) {
  char out[16];
  std::snprintf(out, sizeof(out), "%08x", hash);
  return out;
}

/** The member `name` of an object, or nullptr (a JSON shape check that cannot throw). */
const folly::dynamic* fieldOf(const folly::dynamic& object, const char* name) {
  if (!object.isObject()) {
    return nullptr;
  }
  for (const auto& item : object.items()) {
    if (item.first.isString() && item.first.getString() == name) {
      return &item.second;
    }
  }
  return nullptr;
}

bool stringField(const folly::dynamic& object, const char* name, std::string& out) {
  const auto* value = fieldOf(object, name);
  if (value == nullptr || !value->isString()) {
    return false;
  }
  out = value->getString();
  return true;
}

bool intField(const folly::dynamic& object, const char* name, int64_t& out) {
  const auto* value = fieldOf(object, name);
  if (value == nullptr || !(value->isInt() || value->isBool())) {
    return false;
  }
  // Booleans are written as `true`/`false` (isText, disabled); both shapes read the same.
  out = value->isBool() ? (value->getBool() ? 1 : 0) : value->getInt();
  return true;
}

bool floatField(const folly::dynamic& object, const char* name, float& out) {
  const auto* value = fieldOf(object, name);
  if (value == nullptr || !value->isNumber()) {
    return false;
  }
  out = static_cast<float>(value->asDouble());
  return true;
}

bool tagArray(const folly::dynamic& object, const char* name, std::vector<Tag>& out) {
  const auto* value = fieldOf(object, name);
  if (value == nullptr || !value->isArray()) {
    return false;
  }
  out.clear();
  out.reserve(value->size());
  for (const auto& entry : *value) {
    if (!entry.isInt()) {
      return false;
    }
    out.push_back(static_cast<Tag>(entry.getInt()));
  }
  return true;
}

/** dp/pt rounded to a whole number: the environment's size is compared at that resolution. */
int roundedSize(float value) {
  return static_cast<int>(std::lround(value));
}

} // namespace

int64_t snapshotNowMs() {
  return nowMs();
}

folly::dynamic toDynamic(const Snapshot& snapshot) {
  folly::dynamic nodes = folly::dynamic::array();
  nodes.reserve(snapshot.nodes.size());
  for (const auto& node : snapshot.nodes) {
    folly::dynamic children = folly::dynamic::array();
    children.reserve(node.children.size());
    for (const auto child : node.children) {
      children.push_back(static_cast<int64_t>(child));
    }
    nodes.push_back(folly::dynamic::object(
        "tag", static_cast<int64_t>(node.tag))("component", node.componentName)(
        "jsType", node.jsType)("nativeType", node.nativeType)(
        "propsHash", static_cast<int64_t>(node.propsHash))(
        "props", node.props)("text", node.text)("isText", node.isText)(
        "shellId", node.shellId)("shellColor", node.shellColor)(
        "placeholder", node.placeholder)("boundaryOpen", static_cast<int64_t>(node.boundaryOpen))(
        "boundaryClose", static_cast<int64_t>(node.boundaryClose))("children", std::move(children)));
  }
  folly::dynamic rootChildren = folly::dynamic::array();
  rootChildren.reserve(snapshot.rootChildren.size());
  for (const auto child : snapshot.rootChildren) {
    rootChildren.push_back(static_cast<int64_t>(child));
  }
  return folly::dynamic::object(
      "version", static_cast<int64_t>(snapshot.version))("routeKey", snapshot.routeKey)(
      "appVersion", snapshot.appVersion)("scheme", snapshot.scheme)("locale", snapshot.locale)(
      "width", snapshot.width)("height", snapshot.height)("fontScale", snapshot.fontScale)(
      "capturedAtMs", snapshot.capturedAtMs)("maxAgeMs", snapshot.maxAgeMs)(
      "rootChildren", std::move(rootChildren))("nodes", std::move(nodes));
}

bool fromDynamic(const folly::dynamic& value, Snapshot& snapshot) {
  if (!value.isObject()) {
    return false;
  }
  int64_t version = 0;
  if (!intField(value, "version", version)) {
    return false;
  }
  Snapshot parsed;
  parsed.version = static_cast<uint32_t>(version);
  if (!stringField(value, "routeKey", parsed.routeKey) ||
      !stringField(value, "appVersion", parsed.appVersion) ||
      !stringField(value, "scheme", parsed.scheme) ||
      !stringField(value, "locale", parsed.locale) ||
      !floatField(value, "width", parsed.width) ||
      !floatField(value, "height", parsed.height) ||
      !floatField(value, "fontScale", parsed.fontScale) ||
      !intField(value, "capturedAtMs", parsed.capturedAtMs) ||
      !intField(value, "maxAgeMs", parsed.maxAgeMs) ||
      !tagArray(value, "rootChildren", parsed.rootChildren)) {
    return false;
  }
  const auto* nodes = fieldOf(value, "nodes");
  if (nodes == nullptr || !nodes->isArray()) {
    return false;
  }
  parsed.nodes.reserve(nodes->size());
  for (const auto& entry : *nodes) {
    SnapshotNode node;
    int64_t tag = 0;
    int64_t propsHash = 0;
    int64_t isText = 0;
    if (!intField(entry, "tag", tag) || !stringField(entry, "component", node.componentName) ||
        !stringField(entry, "jsType", node.jsType) || !intField(entry, "propsHash", propsHash) ||
        !stringField(entry, "text", node.text) || !intField(entry, "isText", isText) ||
        !tagArray(entry, "children", node.children)) {
      return false;
    }
    const auto* props = fieldOf(entry, "props");
    if (props == nullptr) {
      return false;
    }
    node.tag = static_cast<Tag>(tag);
    if (!stringField(entry, "nativeType", node.nativeType)) {
      node.nativeType = node.jsType;
    }
    node.propsHash = static_cast<uint32_t>(propsHash);
    node.isText = isText != 0;
    node.props = *props;
    // v3 additions; a file without them (a shell-less capture) reads as no shell and no placeholder.
    int64_t placeholder = 0;
    stringField(entry, "shellId", node.shellId);
    if (const auto* shellColor = fieldOf(entry, "shellColor")) {
      node.shellColor = *shellColor; // the processed colour the JS record sent
    }
    if (intField(entry, "placeholder", placeholder)) {
      node.placeholder = placeholder != 0;
    }
    int64_t boundary = 0;
    if (intField(entry, "boundaryOpen", boundary)) {
      node.boundaryOpen = static_cast<uint8_t>(boundary);
    }
    if (intField(entry, "boundaryClose", boundary)) {
      node.boundaryClose = static_cast<uint8_t>(boundary);
    }
    parsed.nodes.push_back(std::move(node));
  }
  snapshot = std::move(parsed);
  return true;
}

// ---- the store ------------------------------------------------------------------------------------

LoomSnapshotStore& LoomSnapshotStore::shared() {
  static LoomSnapshotStore store;
  return store;
}

void LoomSnapshotStore::setDirectory(std::string directory) {
  std::lock_guard lock(mutex_);
  directory_ = std::move(directory);
  indexLoaded_ = false;
  launchKeys_.clear();
  routes_.clear();
}

void LoomSnapshotStore::setLaunchKey(std::string launchKey) {
  std::lock_guard lock(mutex_);
  launchKey_ = launchKey.empty() ? "default" : std::move(launchKey);
}

std::string LoomSnapshotStore::launchKey() const {
  std::lock_guard lock(mutex_);
  return launchKey_;
}

void LoomSnapshotStore::setEnv(LoomSnapshotEnv env) {
  std::lock_guard lock(mutex_);
  env_ = std::move(env);
}

LoomSnapshotEnv LoomSnapshotStore::env() const {
  std::lock_guard lock(mutex_);
  return env_;
}

uint32_t LoomSnapshotStore::envHash(const std::string& routeKey, const LoomSnapshotEnv& env) {
  uint32_t hash = 2166136261u;
  hash = hashAppend(hash, routeKey);
  hash = hashAppend(hash, "|");
  hash = hashAppend(hash, env.appVersion);
  hash = hashAppend(hash, "|");
  hash = hashAppend(hash, env.scheme);
  hash = hashAppend(hash, "|");
  hash = hashAppend(hash, env.locale);
  hash = hashAppend(hash, "|");
  hash = hashAppend(hash, std::to_string(static_cast<int>(std::lround(env.fontScale * 100))));
  hash = hashAppend(hash, "|");
  hash = hashAppend(hash, std::to_string(roundedSize(env.width)));
  hash = hashAppend(hash, "x");
  hash = hashAppend(hash, std::to_string(roundedSize(env.height)));
  return hash;
}

std::string LoomSnapshotStore::fileNameFor(
    const std::string& routeKey,
    const LoomSnapshotEnv& env) {
  return hexHash(envHash(routeKey, env)) + ".json";
}

bool LoomSnapshotStore::envMatches(const Snapshot& snapshot, const LoomSnapshotEnv& env) {
  return snapshot.appVersion == env.appVersion && snapshot.scheme == env.scheme &&
      snapshot.locale == env.locale && std::abs(snapshot.fontScale - env.fontScale) < 0.01f &&
      std::abs(snapshot.width - env.width) <= 1.0f &&
      std::abs(snapshot.height - env.height) <= 1.0f;
}

std::filesystem::path LoomSnapshotStore::filePath(const std::string& name) const {
  return directory_ / name;
}

void LoomSnapshotStore::readIndexLocked() {
  if (indexLoaded_ || directory_.empty()) {
    return;
  }
  indexLoaded_ = true;
  std::ifstream in(filePath("index.json"), std::ios::binary);
  if (!in) {
    return;
  }
  std::stringstream buffer;
  buffer << in.rdbuf();
  const auto text = buffer.str();
  if (text.empty()) {
    return;
  }
  try {
    const auto parsed = folly::parseJson(text);
    if (const auto* launchKeys = fieldOf(parsed, "launchKeys");
        launchKeys != nullptr && launchKeys->isObject()) {
      for (const auto& entry : launchKeys->items()) {
        if (entry.first.isString() && entry.second.isString()) {
          launchKeys_[entry.first.getString()] = entry.second.getString();
        }
      }
    }
    if (const auto* routes = fieldOf(parsed, "routes");
        routes != nullptr && routes->isObject()) {
      for (const auto& entry : routes->items()) {
        if (!entry.first.isString() || !entry.second.isObject()) {
          continue;
        }
        RouteInfo info;
        int64_t mismatches = 0;
        int64_t disabled = 0;
        stringField(entry.second, "file", info.file);
        intField(entry.second, "mismatches", mismatches);
        intField(entry.second, "disabled", disabled);
        stringField(entry.second, "disabledAtVersion", info.disabledAtVersion);
        intField(entry.second, "lastUsedMs", info.lastUsedMs);
        info.mismatches = static_cast<int>(mismatches);
        info.disabled = disabled != 0;
        routes_[entry.first.getString()] = std::move(info);
      }
    }
  } catch (const std::exception& error) {
    LOG(WARNING) << "Loom snapshots: unreadable index (" << error.what() << "); starting empty";
    launchKeys_.clear();
    routes_.clear();
  }
}

void LoomSnapshotStore::writeIndexLocked() {
  if (directory_.empty()) {
    return;
  }
  folly::dynamic launchKeys = folly::dynamic::object();
  for (const auto& entry : launchKeys_) {
    launchKeys[entry.first] = entry.second;
  }
  folly::dynamic routes = folly::dynamic::object();
  for (const auto& entry : routes_) {
    routes[entry.first] = folly::dynamic::object(
        "file", entry.second.file)("mismatches", entry.second.mismatches)(
        "disabled", entry.second.disabled)("disabledAtVersion", entry.second.disabledAtVersion)(
        "lastUsedMs", entry.second.lastUsedMs);
  }
  const auto text = folly::toJson(
      folly::dynamic::object("launchKeys", std::move(launchKeys))("routes", std::move(routes)));
  writeFileAtomically(filePath("index.json"), text);
}

bool LoomSnapshotStore::writeFileAtomically(
    const std::filesystem::path& path,
    const std::string& contents) {
  std::error_code error;
  std::filesystem::create_directories(path.parent_path(), error);
  auto temporary = path;
  temporary += ".tmp";
  {
    std::ofstream out(temporary, std::ios::binary | std::ios::trunc);
    if (!out) {
      return false;
    }
    out.write(contents.data(), static_cast<std::streamsize>(contents.size()));
    if (!out) {
      return false;
    }
  }
  std::filesystem::rename(temporary, path, error);
  if (error) {
    std::filesystem::remove(temporary, error);
    return false;
  }
  return true;
}

void LoomSnapshotStore::eraseFileLocked(const std::string& file) {
  if (file.empty() || directory_.empty()) {
    return;
  }
  std::error_code error;
  std::filesystem::remove(filePath(file), error);
}

void LoomSnapshotStore::trimLocked() {
  while (routes_.size() > kMaxSnapshots) {
    auto oldest = routes_.end();
    for (auto it = routes_.begin(); it != routes_.end(); ++it) {
      if (it->second.disabled) {
        continue;
      }
      if (oldest == routes_.end() || it->second.lastUsedMs < oldest->second.lastUsedMs) {
        oldest = it;
      }
    }
    if (oldest == routes_.end()) {
      return; // everything is disabled; nothing to trim
    }
    eraseFileLocked(oldest->second.file);
    for (auto it = launchKeys_.begin(); it != launchKeys_.end();) {
      if (it->second == oldest->first) {
        it = launchKeys_.erase(it);
      } else {
        ++it;
      }
    }
    routes_.erase(oldest);
  }
}

void LoomSnapshotStore::preload(const std::string& launchKey) {
  // `env()` locks, so read it before taking the lock here.
  const auto environment = env();
  std::lock_guard lock(mutex_);
  if (preloaded_.valid() && preloadedKey_ == launchKey) {
    return; // already started for this launch
  }
  preloadedKey_ = launchKey;
  preloadedEnv_ = environment;
  auto promise = std::make_shared<std::promise<std::optional<Snapshot>>>();
  preloaded_ = promise->get_future().share();
  std::thread([this, launchKey, environment, promise] {
    std::optional<Snapshot> result;
    try {
      result = load(launchKey, environment);
    } catch (...) {
    }
    promise->set_value(std::move(result));
  }).detach();
}

std::optional<Snapshot> LoomSnapshotStore::takePreloaded(
    const std::string& launchKey,
    const LoomSnapshotEnv& env) {
  std::shared_future<std::optional<Snapshot>> pending;
  LoomSnapshotEnv readEnv;
  {
    std::lock_guard lock(mutex_);
    if (!preloaded_.valid() || preloadedKey_ != launchKey) {
      return std::nullopt;
    }
    pending = preloaded_;
    readEnv = preloadedEnv_;
  }
  if (pending.wait_for(std::chrono::milliseconds(1500)) != std::future_status::ready) {
    LoomMarks::trace("preload", "miss reason=not-ready");
    return std::nullopt;
  }
  const bool sameEnv = readEnv.appVersion == env.appVersion && readEnv.scheme == env.scheme &&
      readEnv.locale == env.locale && readEnv.fontScale == env.fontScale &&
      readEnv.width == env.width && readEnv.height == env.height;
  if (!sameEnv) {
    LoomMarks::trace("preload", "miss reason=env-changed");
    return std::nullopt;
  }
  auto snapshot = pending.get();
  {
    // One launch consumes it: a later surface start (reload) loads the file again.
    std::lock_guard lock(mutex_);
    preloaded_ = {};
  }
  LoomMarks::trace("preload", snapshot.has_value() ? "hit" : "miss reason=no-file");
  return snapshot;
}

std::optional<Snapshot> LoomSnapshotStore::load(
    const std::string& launchKey,
    const LoomSnapshotEnv& env) {
  std::lock_guard lock(mutex_);
  lastLaunch_ = LaunchOutcome{launchKey, "no-directory", 0, 0};
  if (directory_.empty()) {
    return std::nullopt;
  }
  readIndexLocked();
  lastLaunch_.outcome = "unknown-launch";
  const auto mapping = launchKeys_.find(launchKey);
  if (mapping == launchKeys_.end()) {
    return std::nullopt;
  }
  const auto routeKey = mapping->second;
  lastLaunch_.outcome = "no-route";
  const auto route = routes_.find(routeKey);
  if (route == routes_.end()) {
    return std::nullopt;
  }
  reEnableOnNewVersion(route->second, env.appVersion);
  lastLaunch_.outcome = "route-disabled";
  if (route->second.disabled) {
    return std::nullopt;
  }
  const auto name = fileNameFor(routeKey, env);
  const auto path = filePath(name);
  std::error_code error;
  const auto readStart = std::chrono::steady_clock::now();
  lastLaunch_.outcome = "no-file-for-this-environment";
  if (!std::filesystem::exists(path, error)) {
    return std::nullopt;
  }
  lastLaunch_.outcome = "unreadable";
  std::ifstream in(path, std::ios::binary);
  if (!in) {
    return std::nullopt;
  }
  std::stringstream buffer;
  buffer << in.rdbuf();
  const auto text = buffer.str();
  const auto readMs =
      std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - readStart).count();
  LoomMarks::mark(LoomMarks::kReadDone);
  Snapshot snapshot;
  bool ok = false;
  const auto parseStart = std::chrono::steady_clock::now();
  try {
    ok = fromDynamic(folly::parseJson(text), snapshot);
  } catch (const std::exception& error2) {
    LOG(WARNING) << "Loom snapshots: unreadable snapshot " << name << " (" << error2.what()
                 << ")";
  }
  const auto parseMs =
      std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - parseStart).count();
  LoomMarks::mark(LoomMarks::kParseDone);
  LoomMarks::trace(
      "load timings", "read_ms=" + std::to_string(static_cast<int>(readMs)) + " parse_ms=" +
          std::to_string(static_cast<int>(parseMs)) + " bytes=" + std::to_string(text.size()));
  lastLaunch_.readMs = readMs;
  lastLaunch_.parseMs = parseMs;
  lastLaunch_.outcome = "environment-or-version-mismatch";
  if (!ok || snapshot.version != Snapshot::kVersion || snapshot.routeKey != routeKey ||
      !envMatches(snapshot, env)) {
    eraseFileLocked(name);
    route->second.file.clear();
    writeIndexLocked();
    return std::nullopt;
  }
  if (snapshot.capturedAtMs + snapshot.maxAgeMs < nowMs()) {
    lastLaunch_.outcome = "stale";
    eraseFileLocked(name); // stale: a miss, and the file is not kept
    route->second.file.clear();
    writeIndexLocked();
    return std::nullopt;
  }
  // The hit path does no write at all: an index write here (atomic rename) was most of the load
  // time. `recordHydrated` and the next capture keep `lastUsed` current for the LRU.
  route->second.file = name;
  lastLaunch_.outcome = "hit";
  return snapshot;
}

void LoomSnapshotStore::save(const Snapshot& snapshot, const std::string& launchKey) {
  if (snapshot.routeKey.empty()) {
    return;
  }
  std::lock_guard lock(mutex_);
  if (directory_.empty()) {
    return;
  }
  readIndexLocked();
  auto& route = routes_[snapshot.routeKey];
  reEnableOnNewVersion(route, snapshot.appVersion);
  if (route.disabled) {
    return; // a disabled route is not revived by a capture at the same app version
  }
  Snapshot stored = snapshot;
  if (stored.capturedAtMs == 0) {
    stored.capturedAtMs = nowMs();
  }
  if (stored.maxAgeMs <= 0) {
    stored.maxAgeMs = Snapshot{}.maxAgeMs;
  }
  const LoomSnapshotEnv env{
      stored.appVersion, stored.scheme, stored.locale, stored.fontScale, stored.width,
      stored.height};
  const auto name = fileNameFor(stored.routeKey, env);
  if (!writeFileAtomically(filePath(name), folly::toJson(toDynamic(stored)))) {
    LOG(WARNING) << "Loom snapshots: could not write " << name;
    return;
  }
  if (!route.file.empty() && route.file != name) {
    eraseFileLocked(route.file);
  }
  route.file = name;
  route.lastUsedMs = nowMs();
  launchKeys_[launchKey.empty() ? launchKey_ : launchKey] = stored.routeKey;
  trimLocked();
  writeIndexLocked();
}

void LoomSnapshotStore::reEnableOnNewVersion(RouteInfo& route, const std::string& appVersion) {
  if (!route.disabled || route.disabledAtVersion.empty() || route.disabledAtVersion == appVersion) {
    return;
  }
  LoomMarks::trace("route re-enabled", "appVersion=" + appVersion);
  route.disabled = false;
  route.mismatches = 0;
  route.disabledAtVersion.clear();
}

void LoomSnapshotStore::recordMismatch(const std::string& routeKey) {
  std::lock_guard lock(mutex_);
  if (directory_.empty()) {
    return;
  }
  readIndexLocked();
  auto& route = routes_[routeKey];
  route.mismatches++;
  if (route.mismatches >= 2) {
    // Two failed hydrations in a row: this route's snapshot is wrong for the current JS, so it is
    // dropped and the route goes back to a normal launch for good (a capture cannot revive it).
    LoomMarks::trace(
        "route disabled", routeKey + " mismatches=" + std::to_string(route.mismatches));
    route.disabled = true;
    route.disabledAtVersion = env_.appVersion;
    eraseFileLocked(route.file);
    route.file.clear();
  }
  writeIndexLocked();
}

void LoomSnapshotStore::recordHydrated(const std::string& routeKey) {
  std::lock_guard lock(mutex_);
  if (directory_.empty()) {
    return;
  }
  readIndexLocked();
  auto& route = routes_[routeKey];
  route.mismatches = 0; // a successful hydration ends the streak
  route.lastUsedMs = nowMs();
  writeIndexLocked();
}

void LoomSnapshotStore::disable(const std::string& routeKey) {
  std::lock_guard lock(mutex_);
  if (directory_.empty()) {
    return;
  }
  readIndexLocked();
  auto& route = routes_[routeKey];
  route.disabled = true;
  route.disabledAtVersion = env_.appVersion;
  eraseFileLocked(route.file);
  route.file.clear();
  writeIndexLocked();
}

bool LoomSnapshotStore::disabled(const std::string& routeKey) {
  std::lock_guard lock(mutex_);
  if (directory_.empty()) {
    return false;
  }
  readIndexLocked();
  const auto route = routes_.find(routeKey);
  if (route == routes_.end()) {
    return false;
  }
  reEnableOnNewVersion(route->second, env_.appVersion);
  return route->second.disabled;
}

void LoomSnapshotStore::remove(const std::string& routeKey) {
  std::lock_guard lock(mutex_);
  if (directory_.empty()) {
    return;
  }
  readIndexLocked();
  const auto route = routes_.find(routeKey);
  if (route == routes_.end()) {
    return;
  }
  eraseFileLocked(route->second.file);
  route->second.file.clear();
  writeIndexLocked();
}

folly::dynamic LoomSnapshotStore::describe() {
  std::lock_guard lock(mutex_);
  folly::dynamic result = folly::dynamic::object();
  auto routes = folly::dynamic::array();
  if (!directory_.empty()) {
    readIndexLocked();
    const auto launch = launchKeys_.find(launchKey_);
    result["launchRoute"] = launch != launchKeys_.end() ? folly::dynamic(launch->second) : folly::dynamic(nullptr);
    for (const auto& [routeKey, info] : routes_) {
      folly::dynamic entry = folly::dynamic::object("route", routeKey)("file", info.file)(
          "mismatches", info.mismatches)("disabled", info.disabled)(
          "ageMs", info.lastUsedMs > 0 ? nowMs() - info.lastUsedMs : 0);
      if (!info.file.empty()) {
        std::error_code error;
        const auto bytes = std::filesystem::file_size(filePath(info.file), error);
        entry["bytes"] = error ? 0 : static_cast<int64_t>(bytes);
        std::ifstream in(filePath(info.file), std::ios::binary);
        if (in) {
          std::stringstream buffer;
          buffer << in.rdbuf();
          Snapshot snapshot;
          try {
            if (fromDynamic(folly::parseJson(buffer.str()), snapshot)) {
              entry["nodes"] = static_cast<int64_t>(snapshot.nodes.size());
              entry["appVersion"] = snapshot.appVersion;
              entry["scheme"] = snapshot.scheme;
              entry["locale"] = snapshot.locale;
              entry["width"] = snapshot.width;
              entry["height"] = snapshot.height;
              entry["fontScale"] = snapshot.fontScale;
              entry["capturedAgeMs"] = nowMs() - snapshot.capturedAtMs;
            }
          } catch (const std::exception&) {
          }
        }
      }
      routes.push_back(std::move(entry));
    }
  }
  result["routes"] = std::move(routes);
  result["lastLaunch"] = folly::dynamic::object("launchKey", lastLaunch_.launchKey)(
      "outcome", lastLaunch_.outcome)("readMs", lastLaunch_.readMs)(
      "parseMs", lastLaunch_.parseMs);
  return result;
}

} // namespace facebook::react

#endif // LOOM_RENDERER
