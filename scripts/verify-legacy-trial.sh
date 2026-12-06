#!/usr/bin/env bash
# Aggregate-only checks. Do not display patient rows or clinical text.
set -euo pipefail
project_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$project_root"
trial_db=${TRIAL_DB_NAME:-adags_migration_trial_merged}
if [[ ! "$trial_db" =~ ^adags_migration_trial_[a-z0-9_]+$ ]]; then
    printf 'Invalid trial database name.\n' >&2
    exit 1
fi

docker compose exec -T postgres psql -X -U adags -d "$trial_db" -v ON_ERROR_STOP=1 <<'SQL'
SELECT 'patient_count' AS check_name, count(*) AS value FROM patient
UNION ALL SELECT 'patient_links', count(*) FROM legacy_patient_link
UNION ALL SELECT 'historical_records', count(*) FROM legacy_clinical_record
UNION ALL SELECT 'unlinked_historical_patients', count(*)
  FROM legacy_clinical_record r LEFT JOIN legacy_patient_link p
    ON p.source_system = r.source_system AND p.patient_id = r.patient_id
  WHERE p.patient_id IS NULL
UNION ALL SELECT 'reviewed_patient_links', count(*)
  FROM legacy_patient_link WHERE match_method = 'REVIEWED_MATCH'
UNION ALL SELECT 'distinct_linked_patients', count(DISTINCT patient_id)
  FROM legacy_patient_link
UNION ALL SELECT 'merged_patient_historical_records', count(*)
  FROM legacy_clinical_record
  WHERE patient_id = (SELECT patient_id FROM legacy_patient_link WHERE match_method = 'REVIEWED_MATCH')
UNION ALL SELECT 'missing_historical_parents', count(*)
  FROM legacy_clinical_record child
  WHERE child.parent_source_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM legacy_clinical_record parent
    WHERE parent.source_system = child.source_system
      AND parent.source_table = child.parent_source_table
      AND parent.source_id = child.parent_source_id
      AND parent.patient_id = child.patient_id)
UNION ALL SELECT 'timezone_conversion_mismatches', count(*)
  FROM legacy_clinical_record
  WHERE source_local_at AT TIME ZONE 'Africa/Dar_es_Salaam' <> occurred_at
UNION ALL SELECT 'live_encounters', count(*) FROM encounter
UNION ALL SELECT 'live_lab_orders', count(*) FROM lab_order
UNION ALL SELECT 'live_prescription_orders', count(*) FROM prescription_order
ORDER BY check_name;

SELECT source_table, count(*) AS rows
FROM legacy_clinical_record
GROUP BY source_table ORDER BY source_table;

SELECT 'historical_ready_to_dispense' AS check_name, count(*) AS value
FROM legacy_clinical_record
WHERE source_table = 'prescriptions' AND source_status = 'READY_TO_DISPENSE';

SELECT 'lab_result_parameters_preserved' AS check_name,
       coalesce(sum(jsonb_array_length(payload->'parameters')), 0)::bigint AS value
FROM legacy_clinical_record
WHERE source_table = 'lab_results';

DO $$ BEGIN
  IF (SELECT count(*) FROM patient) <> 97
     OR (SELECT count(*) FROM legacy_patient_link) <> 98
     OR (SELECT count(DISTINCT patient_id) FROM legacy_patient_link) <> 97
     OR (SELECT count(*) FROM legacy_patient_link WHERE match_method = 'REVIEWED_MATCH') <> 1
     OR (SELECT count(*) FROM legacy_clinical_record
           WHERE patient_id = (SELECT patient_id FROM legacy_patient_link
                                 WHERE match_method = 'REVIEWED_MATCH')) <> 13
     OR (SELECT count(*) FROM legacy_clinical_record) <> 641
     OR (SELECT count(*) FROM legacy_clinical_record r LEFT JOIN legacy_patient_link p
           ON p.source_system = r.source_system AND p.patient_id = r.patient_id
           WHERE p.patient_id IS NULL) <> 0
  THEN RAISE EXCEPTION 'Merged trial reconciliation failed'; END IF;
END $$;
SQL
