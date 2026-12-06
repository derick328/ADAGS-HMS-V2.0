# Legacy ADAGS clinical migration: discovery and mapping

Source reviewed: the PostgreSQL 17.9 live-schema export `adags-schema.sql` and
`migration-discovery.md`, copied from the old VPS on 2026-12-04. Both are kept
outside this repository. This document contains no patient rows.
The inspected data-only archive SHA-256 is
`62318d44f0fb0d6129d2e5a181ea23f514e3b1a2d4acafd2a80b92f93e3ee2f7`.

## Scope and source counts

| Source table | Rows | Intended destination |
|---|---:|---|
| `patients` | 98 | Target `patient`, with an old-ID mapping |
| `appointments` | 103 | Historical visit context; 77 have consultations and 26 do not |
| `triage_assessments` | 98 | Historical triage and allergy context |
| `medical_records` | 77 | Historical consultations; 71 finalized, 6 open |
| `lab_requests` | 68 | Historical lab requests; 67 completed, 1 pending |
| `lab_results` / `lab_result_parameters` | 67 / 67 | Historical results and analytes |
| `prescriptions` / `dispensed_items` | 204 / 24 | Historical prescriptions and actual dispensing events |
| `diagnoses`, `visit_*`, `ward_*` | 0 | No data to transfer from these paths in this snapshot |

The source report found no broken tested foreign keys or mismatched patient
links. It found 97 patients without a usable national ID, so cross-system
patient matching needs review beyond national-ID lookup. Source `active=false`
must not be interpreted as deceased or deleted: the old system also sets it on
some discharge paths.

The data-only archive was checked without displaying patient rows. Its counts
match the report. All 98 source patients have a nonblank phone number, but one
pair shares normalized first name, last name and date of birth. The operator
reviewed the pair and confirmed they are the same person; one source row has
an abbreviated middle name and the other has the full middle name. The
import now creates 97 target patients from 98 source rows, with 98 source-ID
links so both histories remain traceable. The 77
consultations span 2026-03-30 through 2026-12-03. There are 10 distinct
nonblank lab test codes, one lab request without a code, and 65 distinct
prescribed price items. All 67 lab results have parameter rows.

## Mapping and import order

| Old system | New system or mapping | Rule |
|---|---|---|
| `patients.id` | Import crosswalk: source table + UUID → target `patient.id` | Stable, unique, reusable on retries. Match existing patients only after review; never assume a source UUID is a target UUID. |
| `patients.first_name`, `middle_name`, `last_name`, `date_of_birth`, `gender` | `patient.given_name`, `middle_name`, `family_name`, `date_of_birth`, `gender` | Preserve spelling and DOB provenance. Target requires phone and hospital number; source phone is nullable and source has no hospital number. Resolve missing values and numbering before loading. |
| `patients` address, insurance and next of kin | `patient_address`, `insurance_policy`, `next_of_kin` where mappable | Insurance provider requires an `insurance_scheme` mapping. Do not mark historical insurance as verified without evidence. |
| `appointments.id` and `medical_records.id` | Historical visit/consultation crosswalk, linked to target patient | Preserve both source IDs and original dates. Appointments without consultations remain separate historical visits. Do not place them in a live queue. |
| `triage_assessments` | Historical triage record linked to patient and visit | Preserve recorded vitals, priorities, dates, and allergy text; do not overwrite a current allergy list automatically. |
| `medical_records` | Historical consultation record | Map HPI, histories, examination, notes, plan, follow-up and diagnoses as recorded. Source provisional/final diagnoses are text; target structured `diagnosis` requires ICD-10 codes and title snapshots, so do not invent codes. Preserve the 6 `OPEN` records as historical drafts, not live incomplete consultations. |
| `lab_requests` → `lab_results` → `lab_result_parameters` | Historical lab request/result/analyte records | Keep test name/code, urgency, original status, timestamps, text results, units, ranges, interpretation and verifier attribution. Target live `lab_order` needs `invoice_line_id` and catalogued `lab_test`; target live result also needs a `specimen`. Do not fabricate these or re-run billing/alerts. |
| `prescriptions.price_item_id` → `service_price_items` | Historical prescribed-product snapshot, optionally mapped to target `item` | All 204 source prescriptions use the price-item link, not `medications`. Preserve source product name/code, dosage, frequency, duration, route, stored quantity and packaging meaning. Product matching requires review. |
| `dispensed_items.prescription_id`, `stock_batch_id` | Historical dispense event | Preserve the 24 actual events and dates. Do not adjust current stock or produce a new charge. |

The source has 155 prescriptions in `READY_TO_DISPENSE`, 20 in
`AWAITING_PAYMENT`, 5 in `PENDING`, and 24 in `DISPENSED`. Import all as
historical status snapshots unless an explicitly reviewed subset is chosen
for active carryover. A source prescription is one item; the new system groups
items into `prescription_order` and `prescription_line`.

## Destination design

Use an additive, permissioned historical-record path linked to the target
patient. Keep source IDs, source timestamps, original status, source clinician,
and exact clinical text. Display the history in patient/encounter views with
clear source and date labels. The current operational tables are not a safe
direct destination for this dataset: live encounters affect queues, live lab
orders require billing and specimens, and live prescriptions affect dispensing
and stock. Clinical history remains immutable; later corrections need an
amendment trail. No clinical or financial rows are hard-deleted and no patient
details enter logs. A failed trial import rolls back as one transaction; a
completed trial import rejects a second run to prevent duplicate patients.

## Work required before exporting patient data

1. Decide whether to transfer only completed historical care, all historical
   records, or a reviewed set of unfinished orders for active carryover.
2. The operator confirmed the old application's local timezone as
   `Africa/Dar_es_Salaam`. Convert source `timestamp without time zone` values
   by interpreting them in that zone, then store UTC instants in the target.
   Retain the source wall-clock value and zone as provenance.
3. All 98 source patients have phone numbers, so no telephone placeholder is
   needed for this snapshot. Recheck this on a later export if the source
   continues accepting patients.
4. Define patient matching/review rules and a source-ID crosswalk. Compare
   names, DOB and contact data with existing target patients; the source has
   almost no usable national IDs.
5. Map old `staff.id` to target `app_user.id` where possible; otherwise keep
   the original clinician's attribution as a historical snapshot.
6. Review product and lab-test code/name matches and quantity units. Preserve
   original values when a safe catalogue match is unavailable.
7. Decide whether the six source `OPEN` consultations and the one `PENDING`
   lab request should display as historical unfinished records.
8. Build and test a small synthetic migration set first. Reconcile totals,
   source IDs, dates, text, lab parameters, prescriptions and dispense events
   before any production load.

Once these decisions are settled, export only the approved source tables and
columns to an encrypted staging location. Use a consistent read snapshot so
the related tables agree. Keep that export outside the Git repository, and
remove the staging copy after reconciliation and retention requirements are
met. Do not restore the old database over the target database.
