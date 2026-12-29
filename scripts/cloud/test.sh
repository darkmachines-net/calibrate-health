#!/usr/bin/env bash
# Offline regression tests using temporary manifests, never the active npm trees.
set -euo pipefail
source "$(dirname "$0")/env.sh"
cloud_root=$(mktemp -d)
trap 'rm -rf "$cloud_root"' EXIT
cd "$cloud_root"
mkdir -p backend mobile shared packages/api-client node_modules/.bin
touch package.json package-lock.json backend/package{,-lock}.json mobile/package.json \
  shared/package.json packages/api-client/package.json node_modules/.package-lock.json
touch node_modules/.bin/playwright
chmod +x node_modules/.bin/playwright
root=$(fingerprint .)
backend=$(fingerprint backend)
if current_install . playwright "$root"; then exit 1; fi
echo "$root" >node_modules/.cloud-inputs
current_install . playwright "$root"
echo change >backend/package-lock.json
[[ $(fingerprint backend) != "$backend" && $(fingerprint .) == "$root" ]]
echo change >package-lock.json
if current_install . playwright "$(fingerprint .)"; then exit 1; fi
: >package-lock.json
echo change >mobile/package.json
[[ $(fingerprint .) != "$root" ]]
chmod -x node_modules/.bin/playwright
if current_install . playwright "$root"; then exit 1; fi
touch backend/.env
if clean_checkout 2>/dev/null; then exit 1; fi
echo 'Cloud dependency and dotenv checks passed'
