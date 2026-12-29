#!/usr/bin/env bash
# Prepare cloud-only dependencies from either a clean or refreshed checkout.
set -euo pipefail
source "$(dirname "$0")/env.sh"
cd "$cloud_root"
clean_checkout
[[ $# == 0 || ( $# == 1 && $1 == --dependencies-only ) ]] || {
  echo 'Usage: setup.sh [--dependencies-only]' >&2
  exit 2
}
[[ $(node -v) == v24.22.3 ]] || { echo 'Select Node 24.22.3 in Cloud settings.' >&2; exit 1; }
[[ $(uname -m) == x86_64 ]] || { echo 'Select Linux x86_64 for this JDK.' >&2; exit 1; }
mkdir -p "$npm_config_cache" "$XDG_CACHE_HOME" "$EXPO_HOME" "$GRADLE_USER_HOME" "$PLAYWRIGHT_BROWSERS_PATH"
exec 9>"$cloud_cache/setup.lock"
flock 9
if [[ ! -x $JAVA_HOME/bin/javac ]]; then
  stage=$(mktemp -d "$cloud_cache/jdk.XXXXXX")
  trap 'rm -rf "$stage"' EXIT
  curl --retry 2 -fsSL https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.20%2B8/OpenJDK17U-jdk_x64_linux_hotspot_17.0.20_8.tar.gz -o "$stage/jdk.tar.gz"
  echo "be7668bc030d578b83d6d5ef9221d6d6729bbbca8cf94a7d52e16ac68b5a5a35  $stage/jdk.tar.gz" | sha256sum -c -
  mkdir "$stage/home"
  tar xzf "$stage/jdk.tar.gz" --strip-components=1 -C "$stage/home"
  if [[ -e $JAVA_HOME ]]; then mv "$JAVA_HOME" "$stage/incomplete"; fi
  mv -T "$stage/home" "$JAVA_HOME"
fi

install_tree() {
  local key
  key=$(fingerprint "$1")
  if current_install "$1" "$2" "$key"; then
    echo "Reusing $1/node_modules"
  else
    echo "Installing $1 dependencies"
    (cd "$1" && npm ci --include=dev --no-audit --fund=false --prefer-offline)
    echo "$key" > "$1/node_modules/.cloud-inputs"
  fi
}
install_tree . playwright
install_tree backend prisma
if [[ ${1:-} == --dependencies-only ]]; then
  echo 'Only npm and JDK prepared. Run full setup.sh and doctor.sh before acceptance.'
  exit 0
fi

# npm can suppress dependency lifecycle scripts. Use the locked tools explicitly.
failed=0
if ! npm --prefix backend run prisma:generate; then
  echo 'Prisma failed. Check HTTPS access to binaries.prisma.sh and the managed CA.' >&2
  failed=1
fi
if ! node node_modules/@playwright/test/cli.js install chromium; then
  echo 'Check cdn.playwright.dev and the redirect hosts in scripts/cloud/README.md.' >&2
  failed=1
fi
exit "$failed"
