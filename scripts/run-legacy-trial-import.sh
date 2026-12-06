#!/usr/bin/env bash
# Import the old clinical archive into the isolated adags_migration_trial DB.
set -euo pipefail
umask 077

project_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$project_root"
trial_db=${TRIAL_DB_NAME:-adags_migration_trial_merged}
if [[ ! "$trial_db" =~ ^adags_migration_trial_[a-z0-9_]+$ ]]; then
    printf 'Invalid trial database name.\n' >&2
    exit 1
fi

archive="$HOME/adags-private-migration/legacy-clinical-data.dump"
private_dir="$HOME/adags-private-migration"
if [[ ! -f "$archive" ]]; then
    printf 'Source archive is missing: %s\n' "$archive" >&2
    exit 1
fi
mkdir -p "$private_dir"
chmod 700 "$private_dir"

query() {
    docker compose exec -T postgres psql -X -U adags -d "$trial_db" -Atqc "$1"
}

schema_ready=$(query "SELECT to_regclass('legacy_clinical_record') IS NOT NULL")
if [[ "$schema_ready" != "t" ]]; then
    printf 'Start the trial backend first so Flyway applies V118.\n' >&2
    exit 1
fi

existing_patients=$(query 'SELECT count(*) FROM patient')
if [[ "$existing_patients" != "0" ]]; then
    printf 'Trial database already has patients; import refused.\n' >&2
    exit 1
fi

facility_id=$(query "SELECT id FROM facility WHERE code = 'MAIN'")
actor_id=$(query 'SELECT id FROM app_user ORDER BY created_at, id LIMIT 1')
if [[ -z "$facility_id" || -z "$actor_id" ]]; then
    printf 'Trial facility or import actor is missing.\n' >&2
    exit 1
fi

sql_file="$private_dir/local-trial-import-$(date +%Y%m%d%H%M%S).sql"
python3 scripts/build-legacy-clinical-import.py \
    --archive "$archive" --output "$sql_file" \
    --facility-id "$facility_id" --actor-id "$actor_id" --merge-confirmed-duplicate

docker compose exec -T postgres psql -X -q -U adags -d "$trial_db" < "$sql_file"

printf 'Trial reconciliation counts:\n'
query "SELECT 'patient' || ':' || count(*) FROM patient UNION ALL SELECT 'legacy_patient_link' || ':' || count(*) FROM legacy_patient_link UNION ALL SELECT 'legacy_clinical_record' || ':' || count(*) FROM legacy_clinical_record"
printf 'Private import SQL retained at %s for audit.\n' "$sql_file"
