#!/usr/bin/env bash
# Aggregate-only, read-only reconciliation after the normal database import.
set -euo pipefail
project_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$project_root"
docker compose exec -T postgres psql -X -U adags -d adags -v ON_ERROR_STOP=1 <<'SQL'
BEGIN READ ONLY;
SELECT 'patients' AS check_name, count(*) AS value FROM patient
UNION ALL SELECT 'source_patient_links', count(*) FROM legacy_patient_link
UNION ALL SELECT 'distinct_imported_patients', count(DISTINCT patient_id) FROM legacy_patient_link
UNION ALL SELECT 'historical_records', count(*) FROM legacy_clinical_record
UNION ALL SELECT 'reviewed_identity_links', count(*) FROM legacy_patient_link WHERE match_method='REVIEWED_MATCH'
UNION ALL SELECT 'documented_old_visitors', count(DISTINCT patient_id) FROM legacy_clinical_record
  WHERE source_table='appointments' AND source_status IN ('IN_PROGRESS','COMPLETED')
UNION ALL SELECT 'missing_historical_parents', count(*) FROM legacy_clinical_record child
  WHERE child.parent_source_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM legacy_clinical_record parent WHERE parent.source_system=child.source_system
      AND parent.source_table=child.parent_source_table AND parent.source_id=child.parent_source_id
      AND parent.patient_id=child.patient_id)
UNION ALL SELECT 'timezone_mismatches', count(*) FROM legacy_clinical_record
  WHERE source_local_at AT TIME ZONE 'Africa/Dar_es_Salaam' <> occurred_at
UNION ALL SELECT 'live_encounters', count(*) FROM encounter
UNION ALL SELECT 'live_consultations', count(*) FROM consultation_record
UNION ALL SELECT 'live_prescriptions', count(*) FROM prescription_order
ORDER BY check_name;
SELECT source_table, count(*) AS rows FROM legacy_clinical_record
GROUP BY source_table ORDER BY source_table;
COMMIT;
SQL
