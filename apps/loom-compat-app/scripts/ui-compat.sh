#!/bin/bash
# Runs the UI kit check of one kit on the Android emulator (or the booted iOS simulator), with Loom's fold on and off, and compares the two runs.
#   Usage: scripts/ui-compat.sh <unistyles|nativewind|uniwind|tamagui> [android|ios]
# Metro is started for the kit (COMPAT_UI); the screen reports its measured sizes (ui/measure.ts). Every check must pass
# in both runs and every measurement must be equal: the result must not depend on folding. `_fold*` entries are Loom's counters.
set -uo pipefail
KIT=${1:?kit}
PLATFORM=${2:-android}
BUNDLE_ID=org.reactjs.native.example.LoomCompatApp
SIM=$(xcrun simctl list devices booted | grep -m1 -oE '[0-9A-F-]{36}' || true)
APP="$(cd "$(dirname "$0")/.." && pwd)"
DEV=${ANDROID_SERIAL:-emulator-5554}
OUT=${OUT:-/tmp/ui-compat-$KIT}
mkdir -p "$OUT"
case $KIT in unistyles) LIB=react-native-unistyles ;; *) LIB=$KIT ;; esac

cd "$APP"
for p in $(pgrep -f "[r]eact-native/cli|[r]eact-native start"); do kill $p 2>/dev/null; done
if [ "$PLATFORM" = android ]; then
  adb -s "$DEV" reverse tcp:8081 tcp:8081 >/dev/null
  adb -s "$DEV" shell setprop debug.loom.js_renderer loom
fi

# Folding is switched at build time (`fold: false` of the Babel plugin, COMPAT_FOLD=0): the runtime switch only changes
# whether a compiled block folds, and a folded run and a plain-JSX run are what is compared.
for FOLD in 1 0; do
  for p in $(pgrep -f "[r]eact-native/cli|[r]eact-native start"); do kill $p 2>/dev/null; done
  sleep 1
  : > "$OUT/results.jsonl"
  COMPAT_FOLD=$FOLD COMPAT_UI=$KIT COMPAT_RESULTS="$OUT/results.jsonl" nohup npx react-native start --reset-cache --port 8081 > "$OUT/metro.log" 2>&1 &
  until curl -s localhost:8081/status | grep -q running; do sleep 1; done
  if [ "$PLATFORM" = android ]; then
    adb -s "$DEV" shell setprop debug.loom.js_fold 1
    adb -s "$DEV" shell am force-stop com.loomcompatapp
    adb -s "$DEV" logcat -c
    adb -s "$DEV" shell am start -n com.loomcompatapp/.MainActivity --es scenario "$LIB" >/dev/null
  else
    xcrun simctl terminate "$SIM" "$BUNDLE_ID" >/dev/null 2>&1
    xcrun simctl launch "$SIM" "$BUNDLE_ID" -scenario "$LIB" -LoomJsRenderer loom -LoomJsFold YES >/dev/null
  fi
  for i in $(seq 1 900); do grep -q '"lib"' "$OUT/results.jsonl" && break; sleep 1; done
  cp "$OUT/results.jsonl" "$OUT/fold$FOLD.jsonl"
  if [ "$PLATFORM" = android ]; then
    adb -s "$DEV" logcat -d | grep -E "\[loom-fold\]|FATAL EXCEPTION" | cut -c30-200 > "$OUT/fold$FOLD.log"
    adb -s "$DEV" exec-out screencap -p > "$OUT/fold$FOLD.png"
  else
    xcrun simctl io "$SIM" screenshot "$OUT/fold$FOLD.png" >/dev/null 2>&1
  fi
  echo "fold=$FOLD: $(tail -1 "$OUT/fold$FOLD.jsonl")"
done
for p in $(pgrep -f "[r]eact-native/cli|[r]eact-native start"); do kill $p 2>/dev/null; done
node -e '
const fs=require("fs");const read=f=>{const l=fs.readFileSync(f,"utf8").trim().split("\n").filter(Boolean).pop();return l?JSON.parse(l):null};
const a=read(process.argv[1]),b=read(process.argv[2]);
if(!a||!b){console.log("FAIL: no result",!!a,!!b);process.exit(1)}
const strip=r=>Object.fromEntries(Object.entries(r.checks).filter(([k])=>!k.startsWith("_")));
const same=JSON.stringify(strip(a))===JSON.stringify(strip(b));
console.log("pass(fold on/off):",a.pass,b.pass,"| identical:",same,"| fold on counters:",JSON.stringify(Object.fromEntries(Object.entries(a.checks).filter(([k])=>k.startsWith("_")))));
process.exit(a.pass&&b.pass&&same?0:1)' "$OUT/fold1.jsonl" "$OUT/fold0.jsonl"
