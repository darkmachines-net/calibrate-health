# Calibrate Health in Codex Cloud

Use a private candidate named **calibrate-health-cloud-candidate**. Leave the
existing saved environment, local Codex setup and release workflows alone.
Select Debian 13 x86_64, 4 vCPUs, 16 GiB RAM, 32 GiB disk, rootless Docker
with Compose, and Node 24.22.3 (CI uses 24.19.0). Use the managed system
CA and proxy. The scripts install checksum-pinned Temurin JDK 17 and pass
the managed proxy and Debian Java trust store to Gradle. No Android SDK,
production dotenv files, API keys, cloud credentials or accounts are needed.

Mount `darkmachines-net/calibrate-health` at `/workspace/calibrate-health`
with refresh enabled. Select the reviewed branch containing these scripts.
Keep the package managers preset, including GitHub HTTPS access for the locked
release toolkit and Temurin, npm, Gradle, Maven and Docker Hub. Grant HTTPS
to these additional exact hosts for preparation and dependency refresh.

| Host | Purpose |
| --- | --- |
| binaries.prisma.sh | Native schema engine and checksums |
| cdn.playwright.dev | Pinned Chromium, headless shell and FFmpeg |
| storage.googleapis.com | Chrome for Testing delivery |
| playwright.download.prss.microsoft.com | Playwright FFmpeg delivery and fallback |

Check the locked CLI's `install --dry-run chromium` output and actual redirects
when a version changes. A CONNECT 403 needs a policy review. Keep TLS and
checksum verification enabled. Never use a system browser, custom engine,
manual SQL or generated client from another checkout as acceptance evidence.

## Install script

```bash
set -euo pipefail
cd /workspace/calibrate-health
scripts/cloud/setup.sh
scripts/cloud/doctor.sh
source scripts/cloud/env.sh
npm run lint:kotlin
cloud_docker pull postgres:16-alpine
```

## Start skill and each new task

Run this explicitly after every checkout refresh. Cloud can restore files
without running install or startup again. No application daemon is required.

```bash
cd /workspace/calibrate-health
scripts/cloud/setup.sh && scripts/cloud/doctor.sh
```

Stop on failure. Source `scripts/cloud/env.sh` in each new Bash shell before
using npm. The cloud scripts do this themselves. Setup serializes writers and
checks each tree's `node_modules/.cloud-inputs` against its lockfile,
manifests, npm configuration, Node/npm, OS, architecture and provisioning
revision. Bump the revision in env.sh for changes affecting installed trees.
A missing tree or sentinel also forces npm ci. Prisma generation runs against
the current schema and Playwright selects its matching cached revision.
`--dependencies-only` tests npm/JDK preparation independently of external
binary readiness. It cannot replace the full bootstrap.

Under `/workspace/.cache/calibrate-health/` keep `npm/`, `xdg/` (including
`prisma/`), `gradle/`, `home/.expo/`, `ms-playwright/` and
`temurin-17.0.20+8/`. Expo exports set HOME only for their subprocesses.
Doctor checks both the full browser and default headless shell, engine commit,
generated client, toolchain, Docker and writable paths.

## Validate sequentially

Use a clean checkout without real environment settings. Run these commands
in the same Bash shell, recording the SHA, timings, test totals and skips.

```bash
set -euo pipefail
cd /workspace/calibrate-health
source scripts/cloud/env.sh
git rev-parse HEAD
scripts/cloud/test.sh
npm run test:lint
npm run lint
npm run typecheck
npm run test:dead-code
npm run api:contract:check
npm --prefix backend run build
scripts/cloud/exports.sh
for task in release:check test:release test:operations test:native-release \
  test:mobile-build-tools test:wear:emulator:unit test:deploy; do
  npm run "$task"
done
scripts/cloud/postgres.sh --full
npm run test:expo-web:release
scripts/cloud/smoke.sh
```

`postgres.sh` creates a new PG16 container on a random loopback port with
synthetic credentials. It sets DATABASE_URL, CALIBRATE_AUTH_TEST_DATABASE_URL
and PERFORMANCE_DATABASE_URL only in that process, runs Prisma migrate deploy,
then separately times the auth and query-budget tests in their isolated schemas.
Skipped targeted tests fail the check. `--full` adds npm test before cleanup.
Firebase emulator tests remain opt-in. Smoke serves mobile/dist on loopback
port 4174, runs both CI projects and saves traces and failure captures under
`.codex-screenshots/expo-web-playwright-results/`. Copy evidence before reruns.

Before adopting the candidate, open a fresh task on its published version.
Run the task bootstrap twice and verify the second run reuses both npm trees.
Switch a disposable checkout to a reviewed revision with one lockfile changed,
run bootstrap again and verify only that tree reinstalls. Repeat doctor and
the affected tests. Check the source version and actual tool output in the
new task before changing the default environment.
