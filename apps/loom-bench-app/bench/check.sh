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
# Android uses adb; iOS is pixels-only for now (the simulator has no `dumpsys`).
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

if [ "$PLATFORM" != "android" ]; then
  echo "iOS is pixels-only and not implemented yet; use android, or extend this script."
  exit 2
fi

BASELINE="$OUT/android"
mkdir -p "$BASELINE"
ADB=(adb -s "$DEVICE")

screenshot() {
  local into="$1"
  "${ADB[@]}" exec-out screencap -p > "$into"
}

crop_content() {
  # Drop the status bar and the navigation/tab bar: only the app content is compared.
  local in="$1" out="$2"
  local size w h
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

if [ "$MODE" = "baseline" ]; then
  IFS=',' read -ra LIST <<< "$SCREENS"
  for screen in "${LIST[@]}"; do
    reset_server
    counts_json "$STOCK" "$screen" > "$BASELINE/$screen.json" || { echo "baseline $screen: FAILED"; exit 1; }
    screenshot "$BASELINE/$screen.png"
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
  "${ADB[@]}" install -r "$APK" > /dev/null || { echo "install failed: $APK"; exit 1; }
fi

FAILS=0
IFS=',' read -ra LIST <<< "$SCREENS"
for screen in "${LIST[@]}"; do
  [ -f "$BASELINE/$screen.json" ] || { echo "$screen: FAIL no baseline (run baseline first)"; FAILS=$((FAILS+1)); continue; }
  cur=$(mktemp)
  reset_server
  counts_json "$LOOM" "$screen" > "$cur" || { echo "$screen: FAIL no hierarchy"; FAILS=$((FAILS+1)); rm -f "$cur"; continue; }

  diff_line=$(python3 - "$BASELINE/$screen.json" "$cur" "$BASELINE/allow.json" <<'PY'
import json, sys
base = json.load(open(sys.argv[1]))
cur = json.load(open(sys.argv[2]))
allow = json.load(open(sys.argv[3])).get(base['screen'], {}) if __import__('os').path.exists(sys.argv[3]) else {}
classes = set(base['counts']) | set(cur['counts'])
diffs = []
for cls in sorted(classes):
    a = base['counts'].get(cls, 0)
    b = cur['counts'].get(cls, 0)
    if a == b:
        continue
    expected = allow.get(cls, 0)
    if b - a == expected:
        continue
    diffs.append(f"{cls.split('.')[-1]} {a}->{b}")
print('; '.join(diffs))
PY
)

  screenshot "/tmp/check-$screen.png"
  crop_content "/tmp/check-$screen.png" "/tmp/check-$screen-crop.png"
  crop_content "$BASELINE/$screen.png" "/tmp/check-$screen-base-crop.png"
  pixels=$(magick "/tmp/check-$screen-base-crop.png" "/tmp/check-$screen-crop.png" -alpha off -compose difference -composite -threshold 0 -format "%[fx:round(mean*w*h)]" info:)
  bbox=$(magick "/tmp/check-$screen-base-crop.png" "/tmp/check-$screen-crop.png" -alpha off -compose difference -composite -threshold 0 -format "%@" info:)

  allowance=$(python3 - "\$BASELINE\$screen.json" "$BASELINE/allow.json" <<'PY'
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
