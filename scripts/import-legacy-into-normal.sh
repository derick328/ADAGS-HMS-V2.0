#!/usr/bin/env bash
# Back up and import reviewed historical records into the normal local adags DB.
set -euo pipefail
umask 077
project_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$project_root"
private_dir="$HOME/adags-private-migration"
archive="$private_dir/legacy-clinical-data.dump"
[[ -f "$archive" ]] || { printf 'Private source archive is missing.\n' >&2; exit 1; }
mkdir -p "$private_dir"
chmod 700 "$private_dir"

query() {
  docker compose exec -T postgres psql -X -U adags -d adags -Atq -v ON_ERROR_STOP=1 -c "$1"
}

[[ "$(query "SELECT to_regclass('public.legacy_clinical_record') IS NOT NULL")" == "t" ]] || {
  printf 'Normal database needs migration V118 before import.\n' >&2; exit 1;
}
[[ "$(query 'SELECT count(*) FROM legacy_patient_link')" == "0" ]] || {
  printf 'Normal database already has historical patient links; import refused.\n' >&2; exit 1;
}
baseline=$(query 'SELECT count(*) FROM patient')
facility_id=$(query "SELECT id FROM facility WHERE code = 'MAIN'")
actor_id=$(query "SELECT id FROM app_user WHERE username = 'admin'")
[[ -n "$facility_id" && -n "$actor_id" ]] || {
  printf 'Normal facility or admin import actor is missing.\n' >&2; exit 1;
}

stamp=$(date +%Y%m%d%H%M%S)
backup="$private_dir/normal-adags-before-legacy-$stamp.dump"
sql_file="$private_dir/normal-legacy-import-$stamp.sql"
private_log="$private_dir/normal-legacy-import-$stamp.log"
[[ ! -e "$backup" && ! -e "$sql_file" && ! -e "$private_log" ]] || {
  printf 'Private output filename already exists; rerun in a moment.\n' >&2; exit 1;
}
printf 'Creating private backup of the normal database...\n'
docker compose exec -T postgres pg_dump -U adags -d adags --format=custom --no-owner --no-privileges > "$backup"
pg_restore --list "$backup" > /dev/null
printf 'Backup verified at %s\n' "$backup"

python3 scripts/build-legacy-clinical-import.py \
  --archive "$archive" --output "$sql_file" \
  --facility-id "$facility_id" --actor-id "$actor_id" \
  --merge-confirmed-duplicate --allow-existing-patients

if ! docker compose exec -T postgres psql -X -q -U adags -d adags -v ON_ERROR_STOP=1 \
    < "$sql_file" > "$private_log" 2>&1; then
  printf 'Import failed and rolled back. Private details are in %s\n' "$private_log" >&2
  exit 1
fi

patients=$(query 'SELECT count(*) FROM patient')
links=$(query 'SELECT count(*) FROM legacy_patient_link')
history=$(query 'SELECT count(*) FROM legacy_clinical_record')
printf 'Normal database aggregate counts: patients=%s, source_links=%s, historical_records=%s\n' \
  "$patients" "$links" "$history"
if [[ "$patients" != "$((baseline + 97))" || "$links" != "98" || "$history" != "641" ]]; then
  printf 'Aggregate reconciliation differs from expected; inspect before using the system.\n' >&2
  exit 1
fi
printf 'Normal database import reconciled. Private backup and import files remain outside Git.\n'
