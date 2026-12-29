#!/usr/bin/env bash
# Use CI's JS exports. Expo reads os.homedir() even when caches are redirected.
set -euo pipefail
source "$(dirname "$0")/env.sh"
cd "$cloud_root"
clean_checkout
export HOME="$cloud_cache/home"
time npm run build:expo-web
cd mobile
export NODE_ENV=production NODE_PATH="$PWD/node_modules"
for platform in android ios; do
  time node ../node_modules/expo/bin/cli export --platform "$platform" \
    --output-dir "$cloud_cache/$platform-export"
done
