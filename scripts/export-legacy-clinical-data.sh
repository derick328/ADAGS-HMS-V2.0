#!/usr/bin/env bash
# Run on the old ADAGS VPS. Produces a data-only archive for historical migration.
set -euo pipefail
umask 077

output_dir=/home/derick/ADAGS-HOSPITAL/reports
output_file="$output_dir/legacy-clinical-data.dump"
temporary_file="$output_file.partial"
mkdir -p "$output_dir"
trap 'rm -f "$temporary_file"' EXIT

docker exec postgres sh -c 'PGOPTIONS="-c default_transaction_read_only=on" exec pg_dump --data-only --format=custom --no-owner --no-privileges -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  --table=public.patients \
  --table=public.next_of_kin \
  --table=public.patient_allergies \
  --table=public.appointments \
  --table=public.triage_assessments \
  --table=public.medical_records \
  --table=public.lab_requests \
  --table=public.lab_results \
  --table=public.lab_result_parameters \
  --table=public.prescriptions \
  --table=public.dispensed_items \
  --table=public.service_price_items \
  --table=public.staff \
  --table=public.stock_items \
  --table=public.stock_batches' > "$temporary_file"

test -s "$temporary_file"
mv "$temporary_file" "$output_file"
chmod 600 "$output_file"
printf 'Created %s (%s bytes)\n' "$output_file" "$(wc -c < "$output_file")"
