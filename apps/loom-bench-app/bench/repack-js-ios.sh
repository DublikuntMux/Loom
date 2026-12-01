#!/bin/bash
# Swaps a freshly compiled Hermes bundle into an existing Release iOS app, for JS-only changes: the same idea as
# repack-js.sh, without an 11 GB native rebuild. The copy is signed again (ad hoc for a simulator app; for a device
# app with the certificate named in its own embedded.mobileprovision, keeping its entitlements).
#
#   bench/repack-js-ios.sh <in.app> <out.app>
#
# `in` and `out` may be the same path. The native side of the app must match the JS (this script does not
# rebuild anything native).
set -e
APP="$(cd "$(dirname "$0")/.." && pwd)"
IN=$(cd "$(dirname "${1:?usage: repack-js-ios.sh <in.app> <out.app>}")" && pwd)/$(basename "$1")
OUT=$(cd "$(dirname "${2:?usage: repack-js-ios.sh <in.app> <out.app>}")" && pwd)/$(basename "$2")
TMP=$(mktemp -d)
cd "$APP"
# The bundle Xcode's "Bundle React Native code and images" phase would make: React Native's own
# react-native-xcode.sh from the tree the app builds against (the materialized Loom tree, or the stock package for
# the stock variant), with a Release configuration and the app's Pods (its hermesc). VARIANT=stock for the stock app.
if [ "${VARIANT:-}" = "stock" ]; then RN=node_modules/react-native; export LOOM_BENCH_STOCK=1; else RN=node_modules/.loom/react-native; unset LOOM_BENCH_STOCK; fi
mkdir -p "$TMP/dest"
env CONFIGURATION=Release PLATFORM_NAME="$( [ -f "$IN/embedded.mobileprovision" ] && echo iphoneos || echo iphonesimulator )" \
  CONFIGURATION_BUILD_DIR="$TMP" UNLOCALIZED_RESOURCES_FOLDER_PATH=dest PROJECT_DIR="$APP/ios" PODS_ROOT="$APP/ios/Pods" \
  BUNDLE_COMMAND=bundle /bin/sh -c "\"$APP/$RN/scripts/xcode/with-environment.sh\" \"$APP/$RN/scripts/react-native-xcode.sh\"" > "$TMP/bundle.log" 2>&1 || { tail -20 "$TMP/bundle.log"; exit 1; }
cp "$TMP/dest/main.jsbundle" "$TMP/main.jsbundle"
if [ "$IN" != "$OUT" ]; then
  rm -rf "$OUT"
  cp -R "$IN" "$OUT"
fi
cp "$TMP/main.jsbundle" "$OUT/main.jsbundle"
[ -d "$TMP/dest/assets" ] && cp -R "$TMP/dest/assets" "$OUT/"
if [ -f "$OUT/embedded.mobileprovision" ]; then
  security cms -D -i "$OUT/embedded.mobileprovision" > "$TMP/prov.plist"
  SHA=$(python3 - "$TMP/prov.plist" <<'PY'
import hashlib, plistlib, sys
print(hashlib.sha1(plistlib.load(open(sys.argv[1], 'rb'))['DeveloperCertificates'][0]).hexdigest().upper())
PY
)
  codesign -d --entitlements - --xml "$OUT" 2>/dev/null > "$TMP/entitlements.xml" || true
  codesign -f -s "$SHA" --entitlements "$TMP/entitlements.xml" --generate-entitlement-der --timestamp=none "$OUT"
else
  codesign -f -s - --deep --timestamp=none "$OUT"
fi
echo "repacked $OUT"
rm -rf "$TMP"
