#!/usr/bin/env python3
"""Read-only comparison of source patients with the normal target; counts only."""
import csv
import io
from pathlib import Path
import runpy
import subprocess

project = Path(__file__).resolve().parents[1]
source = runpy.run_path(str(project / "scripts/build-legacy-clinical-import.py"))["read_archive"](
    Path.home() / "adags-private-migration/legacy-clinical-data.dump")
query = """COPY (SELECT id, given_name, family_name, date_of_birth, phone, national_id
             FROM patient) TO STDOUT WITH (FORMAT csv, HEADER true)"""
result = subprocess.run(
    ["docker", "compose", "exec", "-T", "postgres", "psql", "-X", "-U", "adags",
     "-d", "adags", "-v", "ON_ERROR_STOP=1", "-c", query],
    cwd=project, capture_output=True, text=True, check=True,
)
target = list(csv.DictReader(io.StringIO(result.stdout)))

def normalized(value):
    return (value or "").strip().casefold()

counts = {"uuid_collision": 0, "same_name_and_birth_date": 0,
          "same_phone": 0, "same_national_id": 0}
for old in source["patients"]:
    for current in target:
        if old["id"] == current["id"]:
            counts["uuid_collision"] += 1
        if (normalized(old["first_name"]) == normalized(current["given_name"])
                and normalized(old["last_name"]) == normalized(current["family_name"])
                and old["date_of_birth"] == current["date_of_birth"]):
            counts["same_name_and_birth_date"] += 1
        if normalized(old["phone"]) and normalized(old["phone"]) == normalized(current["phone"]):
            counts["same_phone"] += 1
        if normalized(old["national_id"]) and normalized(old["national_id"]) == normalized(current["national_id"]):
            counts["same_national_id"] += 1
print("Existing target patients:", len(target))
for label, count in counts.items():
    print(label + ":", count)
