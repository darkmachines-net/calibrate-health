#!/usr/bin/env bash
# Source in each cloud shell. Keep all writable state outside the refreshed checkout.
cloud_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
cloud_cache="$(dirname "$cloud_root")/.cache/calibrate-health"
export npm_config_cache="$cloud_cache/npm" XDG_CACHE_HOME="$cloud_cache/xdg"
export EXPO_NO_TELEMETRY=1 EXPO_HOME="$cloud_cache/home/.expo" GRADLE_USER_HOME="$cloud_cache/gradle"
export PLAYWRIGHT_BROWSERS_PATH="$cloud_cache/ms-playwright"
export JAVA_HOME="$cloud_cache/temurin-17.0.20+8"
[[ $PATH == "$JAVA_HOME/bin:"* ]] || export PATH="$JAVA_HOME/bin:$PATH"
export CI=1 EXPO_NO_DOTENV=1 EXPO_NO_METRO_WORKSPACE_ROOT=1
unset PLAYWRIGHT_CHROME_PATH PLAYWRIGHT_CHROME_CHANNEL PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD
unset PRISMA_SCHEMA_ENGINE_BINARY PRISMA_ENGINES_MIRROR PRISMA_ENGINES_CHECKSUM_IGNORE_MISSING
unset PLAYWRIGHT_DOWNLOAD_HOST PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST PLAYWRIGHT_FFMPEG_DOWNLOAD_HOST
# Use Debian's CA bundle, including the managed proxy CA. Never persist proxy settings.
export JAVA_TOOL_OPTIONS="-Djavax.net.ssl.trustStore=/etc/ssl/certs/java/cacerts"
if [[ -n ${HTTPS_PROXY:-} ]]; then
  proxy_settings=$(node -e '
    const {hostname,port} = new URL(process.env.HTTPS_PROXY);
    for (const protocol of ["https","http"])
      process.stdout.write(" -D"+protocol+".proxyHost="+hostname+" -D"+protocol+".proxyPort="+(port || 80));
  ')
  export JAVA_TOOL_OPTIONS="$JAVA_TOOL_OPTIONS$proxy_settings"
fi

# Include workspace manifests as npm ci validates them against the root lock.
fingerprint() {
  (
    cd "$cloud_root/$1" || exit 1
    printf '%s\n' 'cloud-v1' "$(node -v)" "$(npm -v)" "$(uname -sm)"
    sha256sum /etc/os-release package.json package-lock.json || exit 1
    if [[ $1 == . ]]; then
      sha256sum mobile/package.json shared/package.json packages/*/package.json || exit 1
    fi
    if [[ -f .npmrc ]]; then sha256sum .npmrc; fi
  ) | sha256sum | cut -d' ' -f1
}

# Keep the success stamp with the tree so a deleted install invalidates it.
current_install() {
  local modules="$1/node_modules"
  [[ -f $modules/.package-lock.json && -x $modules/.bin/$2 &&
     -f $modules/.cloud-inputs && $(<"$modules/.cloud-inputs") == "$3" ]]
}

# Always use the managed local socket, even if a remote context was selected.
cloud_docker() {
  env -u DOCKER_HOST -u DOCKER_CONTEXT -u DOCKER_TLS -u DOCKER_TLS_VERIFY -u DOCKER_CERT_PATH \
    docker --host=unix:///var/run/docker.sock "$@"
}

# Prisma's config imports dotenv before resolving the CLI datasource.
clean_checkout() {
  local file
  for file in {.,backend,backend/prisma,mobile}/.env{,.local,.production,.production.local}; do
    if [[ -e $file ]]; then
      echo "Use a clean cloud checkout without $file" >&2
      return 1
    fi
  done
}
