#!/bin/sh
# Builds hosts/headless and runs the C++ test suites (loom-core-tests and loom-core-headless-tests, each
# once per JS-thread mode) through ctest.
#
#   scripts/test-cpp.sh                 # build into <repo>/build/loom-core and run
#   LOOM_APP=apps/loom-compat-app scripts/test-cpp.sh
#   LOOM_BUILD_DIR=/path scripts/test-cpp.sh
#
# The core is built from a materialized react-native tree (pristine react-native plus Loom's overrides,
# test files included): `loom materialize` builds one from the app named by LOOM_APP (default: the bench
# app, which has react-native installed). Third-party libraries are fetched at the versions React Native
# pins on the first run; set LOOM_USE_SYSTEM_DEPS=ON to use system packages instead.
set -eu

PKG="$(cd "$(dirname "$0")/.." && pwd)"
REPO="$(cd "$PKG/../.." && pwd)"
APP="${LOOM_APP:-$REPO/apps/loom-bench-app}"
case "$APP" in /*) ;; *) APP="$REPO/$APP" ;; esac
BUILD="${LOOM_BUILD_DIR:-$REPO/build/loom-core}"
RN_DIR="$BUILD/react-native"

(cd "$APP" && node "$PKG/bin/loom.js" materialize --out "$RN_DIR")

cmake -S "$PKG/hosts/headless" -B "$BUILD" -G Ninja \
  -DCMAKE_BUILD_TYPE=Release \
  -DLOOM_REACT_NATIVE_DIR="$RN_DIR" \
  ${LOOM_USE_SYSTEM_DEPS:+-DLOOM_USE_SYSTEM_DEPS=$LOOM_USE_SYSTEM_DEPS}
cmake --build "$BUILD" --target loom-core-tests loom-core-headless-tests
ctest --test-dir "$BUILD" --output-on-failure
