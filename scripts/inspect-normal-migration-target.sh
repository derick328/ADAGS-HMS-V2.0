#!/usr/bin/env bash
# Aggregate-only, read-only preflight for the normal local ADAGS database.
set -euo pipefail
project_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$project_root"
docker compose exec -T postgres psql -X -U adags -d adags -v ON_ERROR_STOP=1 <<'SQL'
BEGIN READ ONLY;
SELECT current_database() AS database_name, current_setting('server_version') AS postgres_version;
SELECT coalesce(max(version::integer), 0) AS latest_flyway_version
FROM flyway_schema_history WHERE success AND version ~ '^[0-9]+$';
SELECT 'patients' AS check_name, count(*) AS rows FROM patient
UNION ALL SELECT 'encounters', count(*) FROM encounter
UNION ALL SELECT 'consultations', count(*) FROM consultation_record
UNION ALL SELECT 'lab_orders', count(*) FROM lab_order
UNION ALL SELECT 'prescriptions', count(*) FROM prescription_order
ORDER BY check_name;
SELECT to_regclass('public.legacy_patient_link') IS NOT NULL AS legacy_link_table_exists,
       to_regclass('public.legacy_clinical_record') IS NOT NULL AS legacy_history_table_exists;
COMMIT;
SQL
