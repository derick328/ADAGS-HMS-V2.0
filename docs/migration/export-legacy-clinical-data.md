# Export old ADAGS clinical data for migration

Run on the old VPS only after confirming the migration scope. This is a
read-only database export; it does not change the old system. The archive
contains identifiable patient and clinical data. Keep it outside Git, restrict
file access, and transfer only over SSH.

The source has PostgreSQL 17.9 in a Compose container named `postgres`.
Its `pg_dump` reads a consistent database snapshot. The selected tables
exclude authentication, invoice, payment and payroll data.

```bash
umask 077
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
  --table=public.stock_batches' > /home/derick/ADAGS-HOSPITAL/reports/legacy-clinical-data.dump
chmod 600 /home/derick/ADAGS-HOSPITAL/reports/legacy-clinical-data.dump
pg_restore --list /home/derick/ADAGS-HOSPITAL/reports/legacy-clinical-data.dump | grep 'TABLE DATA' | wc -l
```

The last command should print `15`. If `pg_dump` fails, remove the incomplete
file and report the error before copying anything. Never paste the archive or
its restored SQL into chat or logs.

On the operator's PC, download directly into a private directory outside the
repository:

```bash
mkdir -p ~/adags-private-migration
chmod 700 ~/adags-private-migration
scp derick@144.91.86.96:/home/derick/ADAGS-HOSPITAL/reports/legacy-clinical-data.dump ~/adags-private-migration/
chmod 600 ~/adags-private-migration/legacy-clinical-data.dump
```

The local import work must first restore this archive into an isolated scratch
database alongside the schema-only export, never into the live target database.
Reconcile its table counts to `migration-discovery.md` before mapping rows.
