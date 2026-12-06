#!/usr/bin/env bash
# Start a clean local migration trial without touching the existing adags DB.
set -euo pipefail

project_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$project_root"
trial_db=${TRIAL_DB_NAME:-adags_migration_trial_merged}
if [[ ! "$trial_db" =~ ^adags_migration_trial_[a-z0-9_]+$ ]]; then
    printf 'TRIAL_DB_NAME must start with adags_migration_trial_ and contain only lowercase letters, digits, or underscores.\n' >&2
    exit 1
fi

docker compose up -d postgres redis storage

trial_exists=$(docker compose exec -T postgres psql -U adags -d postgres -Atqc \
  "SELECT 1 FROM pg_database WHERE datname = '$trial_db'")
if [[ "$trial_exists" != "1" ]]; then
    docker compose exec -T postgres createdb -U adags "$trial_db"
fi

bootstrap_applied=false
if [[ "$trial_exists" == "1" ]]; then
    history_exists=$(docker compose exec -T postgres psql -U adags -d "$trial_db" -Atqc \
      "SELECT to_regclass('public.flyway_schema_history') IS NOT NULL")
    if [[ "$history_exists" == "t" ]]; then
        bootstrap_applied=$(docker compose exec -T postgres psql -U adags -d "$trial_db" -Atqc \
          "SELECT EXISTS (SELECT 1 FROM flyway_schema_history WHERE version = '3' AND success)")
    fi
fi

if [[ "$bootstrap_applied" != "t" && -z "${ADAGS_BOOTSTRAP_ADMIN_PASSWORD:-}" ]]; then
    read -r -s -p 'Choose a password for the trial database admin: ' ADAGS_BOOTSTRAP_ADMIN_PASSWORD
    printf '\n'
    export ADAGS_BOOTSTRAP_ADMIN_PASSWORD
fi

cd "$project_root/backend"
# Keep trial login sessions separate from the normal local backend. Browsers
# share localhost cookies across ports, so an old refresh cookie may otherwise
# authenticate a user ID that is absent from this isolated patient database.
DB_NAME="$trial_db" SERVER_PORT=18080 SPRING_DATA_REDIS_DATABASE=1 ./gradlew bootRun
