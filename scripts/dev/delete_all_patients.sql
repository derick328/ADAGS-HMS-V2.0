-- Explicitly requested patient data reset. Run against the intended database.
-- This permanently removes every patient and all dependent appointments,
-- encounters, clinical records, invoices and payments through FK cascade.
\set ON_ERROR_STOP on
BEGIN;
TRUNCATE TABLE patient CASCADE;
COMMIT;
SELECT count(*) AS remaining_patients FROM patient;
