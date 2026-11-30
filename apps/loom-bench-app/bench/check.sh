#!/bin/bash
# One command PASS/FAIL check against stored stock baselines.
#
#   bench/check.sh baseline android "inline,home,chats,notes,shop"
#   bench/check.sh android "inline,home,chats,notes,shop" [--install <apk>]
#
# `baseline` runs the stock app once per screen and stores the view counts (JSON) and a screenshot
# under .local/bench/baselines/<platform>/<screen>.{json,png}. Run it once; rerun only when the stock
# app or the screen code changes.
#
# The check opens each screen in the Loom app, compares counts by class (with the allowlist in
# <baselines>/allow.json for intended differences) and the pixels of the content area (AE). Prints
# one line per screen and exits nonzero on any FAIL.
#
# Android uses adb (`dumpsys activity top`). iOS runs on the booted simulator (SIM=<udid> to pick one): the
# bench app writes its window screenshot and `recursiveDescription` view tree (`-BenchShots`), and the
# class counts come from that tree. `all` is every screen above. Baselines per platform live in
# <baselines>/<platform>/ with their own allow.json (same format).
set -uo pipefail

APP="$(cd "$(dirname "$0")/.." && pwd)"
REPO="$(cd "$APP/../.." && pwd)"
OUT="$REPO/.local/bench/baselines"
DEVICE=${DEVICE:-emulator-5554}
STOCK=${STOCK_PKG:-com.loombenchapp.stock}
LOOM=${LOOM_PKG:-com.loombenchapp.js}
SERVER=${SERVER:-http://localhost:8099}
WAIT_MS=${WAIT_MS:-6000}
# `baseline <platform> <screens>` or `<platform> <screens> [--install <apk>]`.
if [ "${1:-}" = "baseline" ]; then
  MODE=baseline; PLATFORM=${2:?platform}; SCREENS=${3:?screens}
else
  MODE=check; PLATFORM=${1:?usage: check.sh baseline|check <platform> <screens> [--install <apk>]}; SCREENS=${2:?screens}
fi
APK=""
if [ "${3:-}" = "--install" ]; then APK=${4:?--install needs a path}; fi
if [ "${4:-}" = "--install" ]; then APK=${5:?--install needs a path}; fi

if [ "$SCREENS" = "all" ]; then SCREENS="inline,home,chats,notes,shop"; fi
if [ "$PLATFORM" != "android" ] && [ "$PLATFORM" != "ios" ]; then
  echo "platform must be android or ios" >&2
  exit 2
fi

BASELINE="$OUT/$PLATFORM"
mkdir -p "$BASELINE"
ADB=(adb -s "$DEVICE")
# The Loom app runs the Loom JS renderer with view folding on (JS_FOLD=NO turns folding off). Android reads
# both as system properties, iOS as launch arguments (see ios_capture).
if [ "$PLATFORM" = "android" ] && [ "$MODE" = "check" ]; then
  "${ADB[@]}" shell setprop debug.loom.js_renderer loom
  "${ADB[@]}" shell setprop debug.loom.js_fold "$([ "${JS_FOLD:-YES}" = "NO" ] && echo 0 || echo 1)"
fi
SIM=${SIM:-booted}
SHOT_MS=${SHOT_MS:-9000}
if [ "$PLATFORM" = "ios" ]; then
  STOCK=${STOCK_PKG:-com.loombenchapp.bench.stock}
  LOOM=${LOOM_PKG:-com.loombenchapp.bench.js}
fi

screenshot() {
  local into="$1"
  "${ADB[@]}" exec-out screencap -p > "$into"
}

crop_content() {
  # Drop the status bar and the navigation/tab bar: only the app content is compared.
  local in="$1" out="$2"
  local size w h
  if [ "$PLATFORM" = "ios" ]; then
    # The bench window picture has no status bar; the tab bar is the bottom 330 px (3x).
    w=$(magick identify -format %w "$in"); h=$(magick identify -format %h "$in")
    magick "$in" -crop "${w}x$((h - 330))+0+0" +repage "$out"
    return
  fi
  size=$("${ADB[@]}" shell wm size | sed -n 's/.*: //p')
  w=${size%x*}
  h=${size#*x}
  magick "$in" -crop "${w}x$((h - 260))+0+120" +repage "$out"
}

# Presence and other live streams depend on server timing; reset before each capture so stock and
# Loom see the same deterministic initial state.
reset_server() {
  curl -s -m 2 "$SERVER/control/reset" > /dev/null 2>&1 || true
}

counts_json() {
  local pkg="$1" screen="$2"
  node "$APP/bench/view-counts.js" --device "$DEVICE" --pkg "$pkg" --screen "$screen" --server "$SERVER" --wait "$WAIT_MS"
}

# iOS: launches the app on the screen, waits for the bench app to write its window picture and view tree,
# prints the class counts as JSON on stdout and leaves the picture in $2. The Loom app runs the Loom JS
# renderer (`-LoomJsRenderer loom`); the stock app has no such setting.
ios_capture() {
  local pkg="$1" screen="$2" png="$3" data tree args
  data=$(xcrun simctl get_app_container "$SIM" "$pkg" data) || return 1
  rm -f "$data"/Library/Caches/shot-*.png "$data"/Library/Caches/shot-*.txt
  xcrun simctl terminate "$SIM" "$pkg" > /dev/null 2>&1
  args=(-BenchScreen "$screen" -BenchServer "$SERVER" -BenchShots "$SHOT_MS")
  if [ "$pkg" = "$LOOM" ]; then args+=(-LoomJsRenderer loom -LoomJsFold "${JS_FOLD:-YES}"); fi
  xcrun simctl launch "$SIM" "$pkg" "${args[@]}" > /dev/null || return 1
  local waited=0
  while [ ! -f "$data/Library/Caches/shot-$SHOT_MS.txt" ] && [ "$waited" -lt $((SHOT_MS / 1000 + 20)) ]; do
    sleep 1; waited=$((waited + 1))
  done
  [ -f "$data/Library/Caches/shot-$SHOT_MS.txt" ] || return 1
  sleep 1
  cp "$data/Library/Caches/shot-$SHOT_MS.png" "$png"
  tree="$data/Library/Caches/shot-$SHOT_MS.txt"
  python3 - "$screen" "$tree" <<'PY'
import json, re, sys
counts = {}
for line in open(sys.argv[2], encoding='utf-8', errors='replace'):
    match = re.match(r'[\s|]*<(\w+): 0x', line)
    if match:
        counts[match.group(1)] = counts.get(match.group(1), 0) + 1
print(json.dumps({'screen': sys.argv[1], 'counts': counts}))
PY
}

if [ "$MODE" = "baseline" ]; then
  IFS=',' read -ra LIST <<< "$SCREENS"
  for screen in "${LIST[@]}"; do
    reset_server
    if [ "$PLATFORM" = "ios" ]; then
      ios_capture "$STOCK" "$screen" "$BASELINE/$screen.png" > "$BASELINE/$screen.json" || { echo "baseline $screen: FAILED"; exit 1; }
    else
      counts_json "$STOCK" "$screen" > "$BASELINE/$screen.json" || { echo "baseline $screen: FAILED"; exit 1; }
      screenshot "$BASELINE/$screen.png"
    fi
    echo "baseline $screen: saved"
  done
  [ -f "$BASELINE/allow.json" ] || echo '{}' > "$BASELINE/allow.json"
  echo "baseline done -> $BASELINE"
  exit 0
fi

if [ "$MODE" != "check" ]; then
  echo "unknown mode $MODE" >&2
  exit 2
fi

if [ -n "$APK" ]; then
  if [ "$PLATFORM" = "ios" ]; then
    xcrun simctl install "$SIM" "$APK" || { echo "install failed: $APK"; exit 1; }
  else
    "${ADB[@]}" install -r "$APK" > /dev/null || { echo "install failed: $APK"; exit 1; }
  fi
fi

FAILS=0
IFS=',' read -ra LIST <<< "$SCREENS"
for screen in "${LIST[@]}"; do
  [ -f "$BASELINE/$screen.json" ] || { echo "$screen: FAIL no baseline (run baseline first)"; FAILS=$((FAILS+1)); continue; }
  cur=$(mktemp)
  reset_server
  if [ "$PLATFORM" = "ios" ]; then
    ios_capture "$LOOM" "$screen" "/tmp/check-$screen.png" > "$cur" || { echo "$screen: FAIL no view tree"; FAILS=$((FAILS+1)); rm -f "$cur"; continue; }
  else
    counts_json "$LOOM" "$screen" > "$cur" || { echo "$screen: FAIL no hierarchy"; FAILS=$((FAILS+1)); rm -f "$cur"; continue; }
  fi

  diff_line=$(python3 - "$BASELINE/$screen.json" "$cur" "$BASELINE/allow.json" <<'PY'
import json, sys
base = json.load(open(sys.argv[1]))
cur = json.load(open(sys.argv[2]))
allow_all = json.load(open(sys.argv[3])) if __import__('os').path.exists(sys.argv[3]) else {}
allow = allow_all.get(base['screen'], {})
# `_tolerance`: {screen: {class: n}}: screens with live data whose counts move by a few views between runs
# (stock included); a difference within n of the allowed one passes.
tolerance = allow_all.get('_tolerance', {}).get(base['screen'], {})
classes = set(base['counts']) | set(cur['counts'])
diffs = []
for cls in sorted(classes):
    a = base['counts'].get(cls, 0)
    b = cur['counts'].get(cls, 0)
    if a == b:
        continue
    expected = allow.get(cls, 0)
    if abs(b - a - expected) <= tolerance.get(cls, 0):
        continue
    diffs.append(f"{cls.split('.')[-1]} {a}->{b}")
print('; '.join(diffs))
PY
)

  if [ "$PLATFORM" = "android" ]; then screenshot "/tmp/check-$screen.png"; fi
  crop_content "/tmp/check-$screen.png" "/tmp/check-$screen-crop.png"
  crop_content "$BASELINE/$screen.png" "/tmp/check-$screen-base-crop.png"
  pixels=$(magick "/tmp/check-$screen-base-crop.png" "/tmp/check-$screen-crop.png" -alpha off -compose difference -composite -threshold 0 -format "%[fx:round(mean*w*h)]" info:)
  bbox=$(magick "/tmp/check-$screen-base-crop.png" "/tmp/check-$screen-crop.png" -alpha off -compose difference -composite -threshold 0 -format "%@" info:)

  allowance=$(python3 - "$BASELINE/$screen.json" "$BASELINE/allow.json" <<'PY'
import json, sys, os
allow = json.load(open(sys.argv[2])) if os.path.exists(sys.argv[2]) else {}
print(allow.get('_pixels', {}).get(json.load(open(sys.argv[1]))['screen'], 0))
PY
)
  if [ -z "$diff_line" ] && [ "${pixels:-0}" -le "${allowance:-0}" ]; then
    echo "$screen: PASS counts, pixels=$pixels (bbox=$bbox)"
  else
    echo "$screen: FAIL counts [$diff_line] pixels=$pixels bbox=$bbox"
    FAILS=$((FAILS+1))
  fi
  rm -f "$cur"
done

if [ "$FAILS" -ne 0 ]; then
  echo "FAIL: $FAILS screen(s)"
  exit 1
fi
echo "PASS: all screens"
