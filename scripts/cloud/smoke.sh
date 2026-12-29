#!/usr/bin/env bash
# Exercise the local production export via the CI browser projects. Retain traces.
set -euo pipefail
source "$(dirname "$0")/env.sh"
cd "$cloud_root"
clean_checkout
unset CALIBRATE_EXPO_WEB_BASE_URL
[[ -f mobile/dist/index.html ]] || { echo 'Run scripts/cloud/exports.sh first.' >&2; exit 1; }
node node_modules/@playwright/test/cli.js test --config=playwright.expo-web.config.ts \
  --project=desktop-chrome --project=android-phone-chrome --trace=on \
  e2e/expo-web/release-smoke.spec.ts
