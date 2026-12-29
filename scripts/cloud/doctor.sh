#!/usr/bin/env bash
# Check actual cloud dependencies without downloading or touching a database.
set -euo pipefail
source "$(dirname "$0")/env.sh"
cd "$cloud_root"
failed=0
problem() {
  echo "ERROR: $1" >&2
  failed=1
}
clean_checkout || failed=1
echo "$(uname -sm), Debian $(cat /etc/debian_version), Node $(node -v), npm $(npm -v)"
[[ $(cat /etc/debian_version) == 13* && $(uname -sm) == "Linux x86_64" ]] ||
  problem 'Select Debian 13 x86_64.'
[[ $(node -v) == v24.22.3 ]] || problem 'Select Node 24.22.3.'
for dir in "$npm_config_cache" "$XDG_CACHE_HOME" "$EXPO_HOME" "$GRADLE_USER_HOME" "$PLAYWRIGHT_BROWSERS_PATH"; do
  echo "$dir"
  [[ -d $dir && -w $dir ]] || problem "Missing or unwritable cache: $dir"
done
"$JAVA_HOME/bin/javac" -version | grep '^javac 17\.' || problem 'Run setup.sh to install JDK 17.'
cloud_docker info --format '{{.ServerVersion}} {{.SecurityOptions}}' | grep rootless ||
  problem 'Enable managed rootless Docker.'
cloud_docker compose version || problem 'Enable Docker Compose.'
current_install . playwright "$(fingerprint .)" || problem 'Root dependencies stale. Run setup.sh.'
current_install backend prisma "$(fingerprint backend)" || problem 'Backend dependencies stale. Run setup.sh.'

node <<'JS' || problem 'Run setup.sh and check Prisma engine access.'
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const lock = require('./backend/package-lock.json').packages;
const version = require('./backend/node_modules/prisma/package.json').version;
assert.equal(version, lock['node_modules/prisma'].version);
const hash = lock['node_modules/@prisma/engines-version'].version.split('.').at(-1);
const engine = './backend/node_modules/@prisma/engines/schema-engine-debian-openssl-3.0.x';
assert.ok(require('node:fs').existsSync(engine), 'Missing ' + engine);
const actual = execFileSync(engine, ['--version'], {encoding: 'utf8'}).trim();
console.log('Prisma', version, actual);
assert.ok(actual.includes(hash));
assert.equal(require('./backend/node_modules/@prisma/client').Prisma.prismaVersion.client, version);
JS

node --input-type=module <<'JS' || problem 'Run setup.sh and check Playwright downloads and Linux libraries.'
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {chromium} from '@playwright/test';
const require = createRequire(import.meta.url);
const version = require('@playwright/test/package.json').version;
assert.equal(version, require('./package-lock.json').packages['node_modules/@playwright/test'].version);
const pin = require('./node_modules/playwright-core/browsers.json').browsers.find(b => b.name === 'chromium');
console.log('Playwright', version, chromium.executablePath());
for (const channel of ['chromium', undefined]) {
  const browser = await chromium.launch({channel});
  try {
    console.log(channel ?? 'headless shell', browser.version());
    assert.equal(browser.version(), pin.browserVersion);
  } finally {
    await browser.close();
  }
}
JS
exit "$failed"
