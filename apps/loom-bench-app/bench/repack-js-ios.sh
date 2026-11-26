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
npx react-native bundle --platform ios --dev false --entry-file "${ENTRY:-index.js}" \
  --bundle-output "$TMP/main.js" --minify false --reset-cache > "$TMP/bundle.log"
node_modules/hermes-compiler/hermesc/osx-bin/hermesc -emit-binary -O -w -out "$TMP/main.jsbundle" "$TMP/main.js"
if [ "$IN" != "$OUT" ]; then
  rm -rf "$OUT"
  cp -R "$IN" "$OUT"
fi
cp "$TMP/main.jsbundle" "$OUT/main.jsbundle"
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
