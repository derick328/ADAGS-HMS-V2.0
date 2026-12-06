#!/usr/bin/env bash
# Import the reviewed archive into the deployed ADAGS database exactly once.
# Run on the application VPS after V119 is deployed. All PHI stays off Git.
set -euo pipefail
umask 077

if [[ $# -ne 1 ]]; then
  printf 'Usage: bash scripts/import-legacy-into-production.sh /absolute/path/to/legacy-clinical-data.dump\n' >&2
  exit 2
fi
archive=$(realpath -- "$1")
[[ -f "$archive" ]] || { printf 'Source archive is missing.\n' >&2; exit 1; }
command -v pg_restore >/dev/null || { printf 'pg_restore is required on this VPS.\n' >&2; exit 1; }
expected_archive_sha256=62318d44f0fb0d6129d2e5a181ea23f514e3b1a2d4acafd2a80b92f93e3ee2f7
[[ "$(sha256sum "$archive" | cut -d ' ' -f 1)" == "$expected_archive_sha256" ]] || {
  printf 'Source archive differs from the reviewed patient snapshot. Import refused.\n' >&2; exit 1;
}

project_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$project_root"
[[ -f .env.production ]] || { printf 'Production environment file is missing.\n' >&2; exit 1; }
compose=(docker compose --env-file .env.production -f compose.production.yml -f compose.nginx.yml)
query() {
  "${compose[@]}" exec -T postgres psql -X -U adags -d adags -Atq -v ON_ERROR_STOP=1 -c "$1"
}

version=$(query "SELECT max(version::integer) FROM flyway_schema_history WHERE success")
[[ "$version" -ge 119 ]] || { printf 'Deploy backend migration V119 before importing.\n' >&2; exit 1; }
links=$(query "SELECT count(*) FROM legacy_patient_link WHERE source_system = 'ADAGS_LEGACY'")
if [[ "$links" == 98 ]]; then
  printf 'Historical patients are already imported. Running aggregate verification only.\n'
  [[ "$(query "SELECT count(DISTINCT patient_id) FROM legacy_patient_link WHERE source_system = 'ADAGS_LEGACY'")" == 97 ]] || exit 1
  [[ "$(query "SELECT count(*) FROM legacy_clinical_record WHERE source_system = 'ADAGS_LEGACY'")" == 641 ]] || exit 1
  printf 'Verified: 97 imported patients, 98 source links, 641 historical records.\n'
  exit 0
fi
[[ "$links" == 0 ]] || { printf 'Partial historical import found; stop and investigate.\n' >&2; exit 1; }

facility_id=$(query "SELECT id FROM facility WHERE code = 'MAIN'")
actor_ids=$(query "SELECT DISTINCT ra.user_id FROM role_assignment ra JOIN role r ON r.id = ra.role_id WHERE r.code = 'ADMIN' AND ra.revoked_at IS NULL AND ra.valid_from <= now() AND (ra.valid_to IS NULL OR ra.valid_to > now())")
[[ -n "$facility_id" && -n "$actor_ids" && "$actor_ids" != *$'\n'* ]] || {
  printf 'Expected one MAIN facility and one active admin-role import actor.\n' >&2; exit 1;
}
actor_id=$actor_ids
baseline=$(query 'SELECT count(*) FROM patient')

private_dir="$HOME/adags-private-migration"
mkdir -p "$private_dir"
chmod 700 "$private_dir"
stamp=$(date +%Y%m%d%H%M%S)
backup="$private_dir/production-adags-before-legacy-$stamp.dump"
sql_file="$private_dir/production-legacy-import-$stamp.sql"
private_log="$private_dir/production-legacy-import-$stamp.log"
[[ ! -e "$backup" && ! -e "$sql_file" && ! -e "$private_log" ]] || {
  printf 'Private output filename already exists; retry in a moment.\n' >&2; exit 1;
}

printf 'Backing up production database to private storage...\n'
"${compose[@]}" exec -T postgres pg_dump -U adags -d adags --format=custom --no-owner --no-privileges > "$backup"
pg_restore --list "$backup" > /dev/null
printf 'Backup verified. Checking source archive and preparing transaction...\n'
python3 scripts/build-legacy-clinical-import.py \
  --archive "$archive" --output "$sql_file" \
  --facility-id "$facility_id" --actor-id "$actor_id" \
  --merge-confirmed-duplicate --allow-existing-patients \
  --restore-with-postgres-18-container

if ! "${compose[@]}" exec -T postgres psql -X -q -U adags -d adags -v ON_ERROR_STOP=1 \
  < "$sql_file" > "$private_log" 2>&1; then
  printf 'Import rolled back or was refused. Private diagnostic log: %s\n' "$private_log" >&2
  exit 1
fi

patients=$(query 'SELECT count(*) FROM patient')
links=$(query "SELECT count(*) FROM legacy_patient_link WHERE source_system = 'ADAGS_LEGACY'")
history=$(query "SELECT count(*) FROM legacy_clinical_record WHERE source_system = 'ADAGS_LEGACY'")
distinct_patients=$(query "SELECT count(DISTINCT patient_id) FROM legacy_patient_link WHERE source_system = 'ADAGS_LEGACY'")
printf 'Production aggregate counts: patients=%s, imported_patients=%s, source_links=%s, historical_records=%s\n' \
  "$patients" "$distinct_patients" "$links" "$history"
if [[ "$patients" != "$((baseline + 97))" || "$distinct_patients" != 97 || "$links" != 98 || "$history" != 641 ]]; then
  printf 'Reconciliation differs from expected; investigate before using imported records.\n' >&2
  exit 1
fi
printf 'Import reconciled. Backup, SQL and log remain in private storage outside Git.\n'
