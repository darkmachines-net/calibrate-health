#!/usr/bin/env bash
# Run stock migrations and opt-in suites against a disposable, local PG16 only.
set -euo pipefail
source "$(dirname "$0")/env.sh"
cd "$cloud_root"
clean_checkout
[[ $# == 0 || ( $# == 1 && $1 == --full ) ]] || { echo 'Usage: postgres.sh [--full]' >&2; exit 2; }
unset DB_SOCKET_DIR DB_SCHEMA DB_SSLMODE FIREBASE_AUTH_EMULATOR_HOST CALIBRATE_FIREBASE_TEST_OWNED_DB
password=$(openssl rand -hex 20)
container=$(cloud_docker run -d --rm -p 127.0.0.1::5432 \
  -e POSTGRES_USER=calibrate_ci -e POSTGRES_DB=calibrate_ci -e POSTGRES_PASSWORD="$password" postgres:16-alpine)
trap 'cloud_docker rm -fv "$container" >/dev/null' EXIT
trap 'exit 130' INT TERM
port=$(cloud_docker port "$container" 5432/tcp)
[[ $port =~ ^127\.0\.0\.1:[0-9]+$ ]]
export CALIBRATE_AUTH_TEST_DATABASE_URL="postgresql://calibrate_ci:$password@$port/calibrate_ci"
export PERFORMANCE_DATABASE_URL="$CALIBRATE_AUTH_TEST_DATABASE_URL"
export DATABASE_URL="$CALIBRATE_AUTH_TEST_DATABASE_URL?schema=public"
# Check the host-side port after Postgres completes initialization.
ready() {
  node -e '
    const c = new (require("./backend/node_modules/pg").Client)({
      connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 2000
    });
    c.connect().then(() => c.end()).catch(() => process.exit(1))'
}
deadline=$((SECONDS + 60))
until ready; do
  if (( SECONDS >= deadline )); then
    echo 'PG16 did not accept a loopback connection in 60s.' >&2
    exit 1
  fi
  sleep 1
done
echo "PG16 accepted a connection on $port"
[[ -x backend/node_modules/@prisma/engines/schema-engine-debian-openssl-3.0.x ]] || {
  echo "Missing Prisma native engine. Run scripts/cloud/setup.sh." >&2
  exit 1
}
time npm --prefix backend run db:migrate
# Fail even on a successful Node exit if either required test was skipped.
check_database() {
  (cd backend && node -r ts-node/register --test --test-reporter=tap "$@") |
    awk '{print} /^# pass [1-9]/ {passed=1} /^# skipped 0$/ {complete=1} END {exit !(passed && complete)}'
}
time check_database test/browser-login-postgres.test.js test/mobile-session-issuance-postgres.test.js
time check_database test/database-performance.postgres.test.js
if [[ ${1:-} == --full ]]; then
  time npm test
fi
