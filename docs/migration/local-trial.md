# Local trial for historical ADAGS records

The reviewed identity trial uses `adags_migration_trial_merged`, a separate
database beside the normal local `adags` database and the first trial database.
It does not delete or modify either database's patients.
The source archive remains in `~/adags-private-migration/` and contains
identifiable clinical data. Keep it outside Git and chat.

1. Start the isolated backend in one terminal:

   ```bash
   bash ~/ADAGS-HMS-V2.0/scripts/start-legacy-trial.sh
   ```

   If prompted, enter a new password for the trial bootstrap admin. Do not
   share the password. Wait for the backend's `Started` message and leave this
   terminal running. Flyway applies `V118__legacy_clinical_history.sql`.
   Stop the earlier trial backend first if it is still using port 18080.
   Trial sessions use Redis database 1, separate from normal local sessions.
   Open the trial frontend in a private browser window so its localhost login
   cookie does not conflict with a normal-system tab.

2. Run the import in a second terminal:

   ```bash
   bash ~/ADAGS-HMS-V2.0/scripts/run-legacy-trial-import.sh
   ```

   This generates a private SQL file and runs it in one transaction. It
   refuses to run if the trial database already has patients. A failure
   rolls back the patient numbering and all imported records.

3. Expected aggregate counts: `patient:97`, `legacy_patient_link:98`,
   `legacy_clinical_record:641`. The 641 records comprise appointments,
   triage, consultations, lab requests/results, prescriptions and dispensing
   events. Lab parameters are embedded in their result payloads. The source
   snapshot had no patient-allergy-table rows; historical allergy text in
   triage and consultation records is retained for clinical reconciliation.

   The first 2026-12-04 trial imported 98 patients before identity review.
   The operator then confirmed that one pair was the same person, with an
   abbreviated versus full middle name. The revised importer creates one
   patient from the fuller record and keeps both source UUIDs as patient links.
   It accepts that merge only for the reviewed archive checksum and only when
   the two records' other identity and next-of-kin fields agree. A changed
   archive requires another review.

   The first trial's aggregate verification
   found zero missing parent records, zero unmapped historical patients, zero
   timezone conversion mismatches, and zero live encounters, lab orders or
   prescription orders. All 67 lab result parameters were preserved, and the
   155 source `READY_TO_DISPENSE` prescriptions remained historical.

   The backend integration test passed for clinical access, read auditing,
   and immutable imported notes. The frontend TypeScript check and targeted
   history display test also passed.

4. Run `bash ~/ADAGS-HMS-V2.0/scripts/verify-legacy-trial.sh` after the merged
   import. It checks 97 target patients, 98 source links, one reviewed match,
   all 641 historical records, and the confirmed patient's 13 combined
   historical records in the new trial database.

   The merged trial passed on 2026-12-04: 97 patients, 98 links, 641 records,
   13 records on the merged patient, zero missing parents, zero unlinked
   patients, zero timezone mismatches, and zero live encounters, lab orders,
   or prescriptions. All 67 lab result parameters were retained. The 155
   source `READY_TO_DISPENSE` prescriptions remain historical. The final
   `DO` line means the reconciliation assertions completed without error.

5. Verify a small set of patients through the permissioned history endpoint
   and the clinical UI before carrying this to a server. Verify clinical
   dates are Tanzania local times and original statuses are labelled as
   historical.

   To run the frontend against the isolated trial backend, use a third
   terminal:

   ```bash
   cd ~/ADAGS-HMS-V2.0/frontend
   VITE_BACKEND_ORIGIN=http://localhost:18080 pnpm run dev
   ```

   The imported history is protected by clinical permissions and a current
   care relationship. A doctor sees it while treating that patient; the
   bootstrap admin cannot read clinical notes.

   On a new visit, the receptionist and doctor count documented old visits
   when labelling the patient as returning. Old scheduled appointments with
   no evidence of attendance do not count. The first new encounter after a
   documented old visit is numbered as a revisit on the presence board. The
   doctor sees each documented old visit, with its consultation details, lab
   requests/results, and prescriptions grouped inside it. Old triage and
   dispensing rows remain archived but are not shown in this clinical history
   view. Unattended scheduled appointments are not shown as previous visits.
   Patients with only old scheduled appointments or registration and no
   documented attended visit show "First visit" on their first new encounter.
   In this archive, 93 imported patients have a documented prior visit and
   four do not. The targeted backend integration tests for visit numbering,
   returning status, and permissioned clinical history passed; the frontend
   TypeScript check, history component test, and production build passed.

6. The same-name/DOB pair was reviewed locally and confirmed as one person.
   To regenerate the private review file if needed:

   ```bash
   python3 ~/ADAGS-HMS-V2.0/scripts/review-legacy-patient-identities.py
   ```

   Open `~/adags-private-migration/identity-review.csv` on your PC. It
   contains patient identifiers and must not be placed in Git or chat. The
   merged trial keeps the two source UUIDs in separate crosswalk rows that
   point to one target patient. Do not share the CSV.

The trial importer requires an empty target. The normal local database was
imported separately after a private backup and an identity-overlap check.
Production uses `scripts/import-legacy-into-production.sh` after the deployed
backend reaches migration V119. That script backs up production, checks for
existing source links and identity overlap, and reconciles aggregate counts.
Do not apply trial SQL to the normal or production database.
