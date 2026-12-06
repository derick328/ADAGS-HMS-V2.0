#!/usr/bin/env python3
"""Build a private, transactional SQL import from the old ADAGS data archive.

The output contains patient data. Keep it outside Git and do not print it.
The target must be a newly initialized database with zero patients.
"""

import argparse
from collections import Counter, defaultdict
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from uuid import UUID
from zoneinfo import ZoneInfo


SOURCE_SYSTEM = "ADAGS_LEGACY"
SOURCE_ZONE = ZoneInfo("Africa/Dar_es_Salaam")
REVIEWED_ARCHIVE_SHA256 = "62318d44f0fb0d6129d2e5a181ea23f514e3b1a2d4acafd2a80b92f93e3ee2f7"
COPY_HEADER = re.compile(r"^COPY public\.(\w+) \((.*)\) FROM stdin;$")
EXPECTED_TABLES = {
    "patients", "next_of_kin", "patient_allergies", "appointments",
    "triage_assessments", "medical_records", "lab_requests", "lab_results",
    "lab_result_parameters", "prescriptions", "dispensed_items",
    "service_price_items", "staff", "stock_items", "stock_batches",
}
CLINICAL_TABLES = (
    "appointments", "triage_assessments", "medical_records", "lab_requests",
    "lab_results", "prescriptions", "dispensed_items",
)
COPY_ESCAPE = re.compile(r"\\(x[0-9a-fA-F]{1,2}|[0-7]{1,3}|.)", re.DOTALL)


def decode_copy(value):
    if value == r"\N":
        return None

    def replace(match):
        code = match.group(1)
        named = {"b": "\b", "f": "\f", "n": "\n", "r": "\r", "t": "\t", "v": "\v"}
        if code in named:
            return named[code]
        if code.startswith("x"):
            return chr(int(code[1:], 16))
        if code[0] in "01234567":
            return chr(int(code, 8))
        return code

    return COPY_ESCAPE.sub(replace, value)


def read_archive(archive, restore_with_postgres_18_container=False):
    command = ["pg_restore", "--data-only", "--file=-", str(archive)]
    if restore_with_postgres_18_container:
        command = [
            "docker", "run", "--rm", "--network", "none",
            "--mount", f"type=bind,source={archive.resolve()},target=/archive,readonly",
            "postgres:18-alpine", "pg_restore", "--data-only", "--file=-", "/archive",
        ]
    result = subprocess.run(
        command,
        capture_output=True, text=True, check=False,
    )
    if result.returncode:
        if restore_with_postgres_18_container:
            raise RuntimeError("PostgreSQL 18 restore container could not read the source archive; check Docker image availability")
        raise RuntimeError("pg_restore could not read the source archive")
    rows = defaultdict(list)
    table = None
    columns = []
    for line in result.stdout.splitlines():
        if table is None:
            match = COPY_HEADER.match(line)
            if match:
                table = match.group(1)
                columns = match.group(2).split(", ")
            continue
        if line == r"\.":
            table = None
            continue
        values = [decode_copy(value) for value in line.split("\t")]
        if len(values) != len(columns):
            raise ValueError(f"Malformed COPY row in {table}")
        rows[table].append(dict(zip(columns, values)))
    if table is not None or set(rows) != EXPECTED_TABLES - {"patient_allergies"}:
        # pg_dump omits COPY blocks for empty tables.
        missing = EXPECTED_TABLES - set(rows)
        if table is not None or missing - {"patient_allergies"}:
            raise ValueError("Archive has an incomplete clinical table set")
    return rows


def sql(value):
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    return "'" + str(value).replace("'", "''") + "'"


def json_sql(value):
    return sql(json.dumps(value, ensure_ascii=False, separators=(",", ":"))) + "::jsonb"


def uuid(value):
    return str(UUID(value))


def nonblank(value):
    return value.strip() if value and value.strip() else None


def event_time(row, table):
    field = {
        "appointments": "scheduled_date_time",
        "triage_assessments": "assessment_date_time",
        "medical_records": "visit_date",
        "lab_requests": "requested_at",
        "lab_results": "result_date_time",
        "prescriptions": "created_at",
        "dispensed_items": "dispensed_at",
    }[table]
    local_text = row[field]
    if not local_text:
        raise ValueError(f"Missing event timestamp in {table}")
    local = datetime.fromisoformat(local_text)
    if local.tzinfo is not None:
        raise ValueError(f"Unexpected timezone in {table}")
    instant = local.replace(tzinfo=SOURCE_ZONE).astimezone(timezone.utc)
    return local_text, instant.isoformat()


def reviewed_identity_map(rows, archive_sha256):
    """Merge only the one identity pair confirmed by the operator for this archive."""
    if archive_sha256 != REVIEWED_ARCHIVE_SHA256:
        raise ValueError("The archive changed; the reviewed identity decision must be repeated")
    groups = defaultdict(list)
    for patient in rows["patients"]:
        key = (patient["first_name"].casefold().strip(),
               patient["last_name"].casefold().strip(), patient["date_of_birth"])
        groups[key].append(patient)
    candidates = [group for group in groups.values() if len(group) > 1]
    if len(candidates) != 1 or len(candidates[0]) != 2:
        raise ValueError("Expected exactly one reviewed two-record identity pair")
    first, second = candidates[0]
    allowed_differences = {"id", "created_at", "updated_at", "active", "next_of_kin_id", "middle_name"}
    if {key for key in first if first[key] != second[key]} - allowed_differences:
        raise ValueError("The reviewed patient records differ in an unexpected field")
    short, full = sorted((first, second), key=lambda patient: len(patient["middle_name"] or ""))
    if not short["middle_name"] or not full["middle_name"] or full["middle_name"][0].casefold() != short["middle_name"][0].casefold():
        raise ValueError("The reviewed middle names do not share an initial")
    kin = {row["id"]: row for row in rows["next_of_kin"]}
    first_kin, second_kin = kin[first["next_of_kin_id"]], kin[second["next_of_kin_id"]]
    kin_metadata = {"id", "created_at", "updated_at"}
    if {key for key in first_kin if first_kin[key] != second_kin[key]} - kin_metadata:
        raise ValueError("The reviewed next-of-kin records differ")
    return {short["id"]: full["id"]}


def write_import(rows, output, facility_id, actor_id, identity_map=None, allow_existing_patients=False):
    identity_map = identity_map or {}
    patients = {row["id"]: row for row in rows["patients"]}
    medical_records = {row["id"]: row for row in rows["medical_records"]}
    lab_requests = {row["id"]: row for row in rows["lab_requests"]}
    prescriptions = {row["id"]: row for row in rows["prescriptions"]}
    price_items = {row["id"]: row for row in rows["service_price_items"]}
    staff = {row["id"]: row for row in rows["staff"]}
    kin = {row["id"]: row for row in rows["next_of_kin"]}
    batches = {row["id"]: row for row in rows["stock_batches"]}
    parameters = defaultdict(list)
    for row in rows["lab_result_parameters"]:
        parameters[row["lab_result_id"]].append(row)
    allergies = defaultdict(list)
    for row in rows["patient_allergies"]:
        allergies[row["patient_id"]].append(row)

    def patient_id(table, row):
        if table in ("appointments", "triage_assessments", "medical_records", "lab_requests"):
            result = row["patient_id"]
        elif table == "lab_results":
            result = lab_requests[row["lab_request_id"]]["patient_id"]
        elif table == "prescriptions":
            result = medical_records[row["medical_record_id"]]["patient_id"]
        else:
            prescription = prescriptions[row["prescription_id"]]
            result = medical_records[prescription["medical_record_id"]]["patient_id"]
        if result not in patients:
            raise ValueError(f"Unlinked patient in {table}")
        return identity_map.get(result, result)

    def parent(table, row):
        if table in ("triage_assessments", "medical_records"):
            return ("appointments", row["appointment_id"]) if row["appointment_id"] else (None, None)
        if table == "lab_requests":
            return ("medical_records", row["medical_record_id"]) if row["medical_record_id"] else (None, None)
        if table == "lab_results":
            return "lab_requests", row["lab_request_id"]
        if table == "prescriptions":
            return "medical_records", row["medical_record_id"]
        if table == "dispensed_items":
            return "prescriptions", row["prescription_id"]
        return None, None

    def clinician_name(staff_id):
        person = staff.get(staff_id)
        return " ".join(part for part in (person["first_name"], person["last_name"]) if part) if person else None

    def author(table, row):
        staff_id = {
            "appointments": row.get("doctor_id"),
            "triage_assessments": row.get("nurse_id"),
            "medical_records": row.get("attending_doctor_id"),
            "lab_requests": row.get("requesting_doctor_id"),
            "lab_results": row.get("performed_by_id"),
            "prescriptions": medical_records[row["medical_record_id"]].get("attending_doctor_id") if table == "prescriptions" else None,
            "dispensed_items": row.get("dispensed_by_id"),
        }[table]
        return clinician_name(staff_id)

    def payload(table, row):
        result = dict(row)
        if table == "lab_results":
            result["parameters"] = parameters[row["id"]]
        elif table == "prescriptions":
            item = price_items.get(row["price_item_id"])
            result["product"] = None if item is None else {
                key: item[key] for key in ("id", "item_id", "product_code", "product_name", "type")
            }
        elif table == "lab_requests":
            item = price_items.get(row["service_price_item_id"])
            result["catalogue_item"] = None if item is None else {
                key: item[key] for key in ("id", "item_id", "product_code", "product_name", "type")
            }
        elif table == "dispensed_items":
            batch = batches.get(row["stock_batch_id"])
            result["batch"] = None if batch is None else {
                key: batch[key] for key in ("id", "batch_number", "expiry_date", "unit")
            }
        return result

    def status(table, row):
        field = {
            "appointments": "status", "triage_assessments": "triage_priority",
            "medical_records": "consultation_status", "lab_requests": "status",
            "lab_results": "interpretation", "prescriptions": "pharmacy_status",
            "dispensed_items": None,
        }[table]
        return row[field] if field else None

    def title(table, row):
        if table == "lab_requests":
            return row["test_name"]
        if table == "prescriptions":
            item = price_items.get(row["price_item_id"])
            return item["product_name"] if item else "Prescription"
        return {
            "appointments": "Visit", "triage_assessments": "Triage",
            "medical_records": "Consultation", "lab_results": "Laboratory result",
            "dispensed_items": "Medicine dispensed",
        }.get(table)

    year = datetime.now(SOURCE_ZONE).year
    descriptor = os.open(output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
        handle.write("-- Private clinical migration file. Contains patient data. Do not commit.\n")
        handle.write("\\set ON_ERROR_STOP on\n\\set VERBOSITY terse\nSET standard_conforming_strings = on;\nBEGIN;\n")
        handle.write("DO $guard$ BEGIN\n")
        if not allow_existing_patients:
            handle.write("  IF EXISTS (SELECT 1 FROM patient) THEN RAISE EXCEPTION 'Import requires an empty patient table'; END IF;\n")
        else:
            handle.write("  IF EXISTS (SELECT 1 FROM legacy_patient_link WHERE source_system = " + sql(SOURCE_SYSTEM) + ") THEN RAISE EXCEPTION 'Source already imported'; END IF;\n")
            handle.write("  IF EXISTS (SELECT 1 FROM patient existing JOIN (VALUES\n")
            source_identity_rows = []
            for source_patient in patients.values():
                source_identity_rows.append("    (" + ", ".join(sql(value) for value in (
                    source_patient["id"], source_patient["first_name"], source_patient["last_name"],
                    source_patient["date_of_birth"], nonblank(source_patient["phone"]),
                    nonblank(source_patient["national_id"]))) + ")")
            handle.write(",\n".join(source_identity_rows))
            handle.write("\n  ) AS source(source_id, given_name, family_name, dob, phone, national_id) ON\n")
            handle.write("    existing.id::text = source.source_id OR\n")
            handle.write("    (lower(trim(existing.given_name)) = lower(trim(source.given_name)) AND\n")
            handle.write("     lower(trim(existing.family_name)) = lower(trim(source.family_name)) AND\n")
            handle.write("     existing.date_of_birth::text = source.dob) OR\n")
            handle.write("    (source.phone IS NOT NULL AND lower(trim(existing.phone)) = lower(trim(source.phone))) OR\n")
            handle.write("    (source.national_id IS NOT NULL AND lower(trim(existing.national_id)) = lower(trim(source.national_id)))\n")
            handle.write("  ) THEN RAISE EXCEPTION 'Existing patient may match source; review before importing'; END IF;\n")
        handle.write("  IF NOT EXISTS (SELECT 1 FROM facility WHERE id = " + sql(facility_id) + ") THEN RAISE EXCEPTION 'Facility not found'; END IF;\n")
        handle.write("  IF NOT EXISTS (SELECT 1 FROM app_user WHERE id = " + sql(actor_id) + ") THEN RAISE EXCEPTION 'Import actor not found'; END IF;\n")
        handle.write("  IF to_regclass('legacy_clinical_record') IS NULL THEN RAISE EXCEPTION 'Apply V118 first'; END IF;\n")
        handle.write("END $guard$;\n")

        for patient in sorted((row for row in patients.values() if row["id"] not in identity_map),
                              key=lambda row: (row["registration_date"], row["id"])):
            patient_uuid = uuid(patient["id"])
            handle.write("WITH allocated AS (\n")
            handle.write("  INSERT INTO sequence_counter (sequence_name, facility_id, year, last_value)\n")
            handle.write("  VALUES ('HOSPITAL_NO', " + sql(facility_id) + f", {year}, 1)\n")
            handle.write("  ON CONFLICT (sequence_name, facility_id, year) DO UPDATE\n")
            handle.write("  SET last_value = sequence_counter.last_value + 1 RETURNING last_value\n")
            handle.write("), selected_facility AS (SELECT code FROM facility WHERE id = " + sql(facility_id) + ")\n")
            handle.write("INSERT INTO patient (id, hospital_no, given_name, middle_name, family_name, date_of_birth,\n")
            handle.write("  dob_is_estimated, gender, marital_status, national_id, phone, email, occupation,\n")
            handle.write("  identity_provisional, active, created_by)\n")
            handle.write("SELECT " + sql(patient_uuid) + ", selected_facility.code || '-" + str(year) + "-' ||\n")
            handle.write("  lpad(allocated.last_value::text, 6, '0'), " + ", ".join(sql(value) for value in (
                patient["first_name"], patient["middle_name"], patient["last_name"],
                patient["date_of_birth"], True, patient["gender"], patient["marital_status"],
                nonblank(patient["national_id"]), patient["phone"], patient["email"],
                patient["occupation"], False, True, actor_id,
            )) + "\nFROM allocated CROSS JOIN selected_facility;\n")
            old_kin = kin.get(patient["next_of_kin_id"])
            if old_kin:
                relation = old_kin["relationship"].strip().upper()
                allowed = {"SPOUSE", "PARENT", "CHILD", "SIBLING", "GUARDIAN", "FRIEND"}
                target_relation = relation if relation in allowed else "OTHER"
                other = None if target_relation != "OTHER" else old_kin["relationship"]
                handle.write("INSERT INTO next_of_kin (patient_id, full_name, relationship, relationship_other, phone, is_guardian) VALUES (" +
                             ", ".join(sql(value) for value in (patient_uuid, old_kin["full_name"], target_relation,
                                                               other, old_kin["phone"], target_relation == "GUARDIAN")) + ");\n")
            if any(nonblank(patient[key]) for key in ("street", "city", "province")):
                handle.write("INSERT INTO patient_address (patient_id, address_type, region, district, street_or_village) VALUES (" +
                             ", ".join(sql(value) for value in (patient_uuid, "CURRENT", patient["province"],
                                                               patient["city"], patient["street"])) + ");\n")
            handle.write("INSERT INTO audit_log (actor_user_id, action, resource_type, resource_id, patient_id) VALUES (" +
                         ", ".join(sql(value) for value in (actor_id, "PATIENT_IMPORTED_LEGACY", "PATIENT", patient_uuid, patient_uuid)) + ");\n")
            handle.write("INSERT INTO outbox_event (event_type, payload) VALUES ('PatientImportedLegacy', " +
                         json_sql({"patientId": patient_uuid, "sourceSystem": SOURCE_SYSTEM}) + ");\n")

        for patient in sorted(patients.values(), key=lambda row: row["id"]):
            source_id = uuid(patient["id"])
            target_id = uuid(identity_map.get(source_id, source_id))
            source_payload = dict(patient)
            source_payload["patient_allergies"] = allergies[source_id]
            source_payload["next_of_kin"] = kin.get(patient["next_of_kin_id"])
            handle.write("INSERT INTO legacy_patient_link (source_system, source_patient_id, patient_id, imported_by, match_method, source_payload) VALUES (" +
                         ", ".join((sql(SOURCE_SYSTEM), sql(source_id), sql(target_id), sql(actor_id),
                                    sql("REVIEWED_MATCH" if source_id in identity_map else "CREATED"),
                                    json_sql(source_payload))) + ");\n")

        records = []
        for table in CLINICAL_TABLES:
            for row in rows[table]:
                local, instant = event_time(row, table)
                records.append((instant, table, row["id"], local, row))
        for instant, table, source_id, local, row in sorted(records):
            parent_table, parent_id = parent(table, row)
            values = (
                SOURCE_SYSTEM, table, uuid(source_id), patient_id(table, row), facility_id,
                parent_table, parent_id, instant, local, "Africa/Dar_es_Salaam",
                status(table, row), author(table, row), title(table, row),
            )
            handle.write("INSERT INTO legacy_clinical_record (source_system, source_table, source_id, patient_id, facility_id,\n")
            handle.write("  parent_source_table, parent_source_id, occurred_at, source_local_at, source_timezone,\n")
            handle.write("  source_status, author_snapshot, title, payload, imported_by) VALUES (" +
                         ", ".join(sql(value) for value in values) + ", " + json_sql(payload(table, row)) + ", " + sql(actor_id) + ");\n")
        handle.write("COMMIT;\n\\echo Historical import committed.\n")
    return len(records)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--facility-id", required=True)
    parser.add_argument("--actor-id", required=True)
    parser.add_argument("--merge-confirmed-duplicate", action="store_true",
                        help="Apply the operator-reviewed identity decision for the pinned archive")
    parser.add_argument("--allow-existing-patients", action="store_true",
                        help="Preserve existing patients; stop if an identifier or identity may overlap")
    parser.add_argument("--restore-with-postgres-18-container", action="store_true",
                        help="Read a newer custom archive with an isolated pg_restore 18 container")
    arguments = parser.parse_args()
    facility_id = uuid(arguments.facility_id)
    actor_id = uuid(arguments.actor_id)
    if arguments.output.resolve().is_relative_to(Path(__file__).resolve().parents[1]):
        parser.error("Output must be outside the Git repository")
    if arguments.output.exists():
        parser.error("Output already exists; choose a new private filename")
    rows = read_archive(arguments.archive, arguments.restore_with_postgres_18_container)
    archive_sha256 = hashlib.sha256(arguments.archive.read_bytes()).hexdigest()
    identity_map = reviewed_identity_map(rows, archive_sha256) if arguments.merge_confirmed_duplicate else {}
    names = Counter((r["first_name"].casefold().strip(), r["last_name"].casefold().strip(),
                     r["date_of_birth"]) for r in rows["patients"])
    record_count = write_import(rows, arguments.output, facility_id, actor_id, identity_map,
                                arguments.allow_existing_patients)
    print(json.dumps({
        "source_patients": len(rows["patients"]), "target_patients": len(rows["patients"]) - len(identity_map),
        "patient_links": len(rows["patients"]), "historical_records": record_count,
        "possible_same_name_dob_groups": sum(count > 1 for count in names.values()),
        "reviewed_identity_merges": len(identity_map),
        "source_archive_sha256": archive_sha256,
        "output": str(arguments.output),
    }, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (KeyError, ValueError, RuntimeError) as error:
        print(f"Import generation failed: {error}", file=sys.stderr)
        sys.exit(1)
