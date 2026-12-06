#!/usr/bin/env python3
"""Write a private CSV of same-name/DOB source patients for human review."""

from collections import defaultdict
import csv
import os
from pathlib import Path
import runpy


project_root = Path(__file__).resolve().parents[1]
helpers = runpy.run_path(str(project_root / "scripts/build-legacy-clinical-import.py"))
archive = Path.home() / "adags-private-migration/legacy-clinical-data.dump"
output = Path.home() / "adags-private-migration/identity-review.csv"
if output.exists():
    raise SystemExit("Private review file already exists; remove it manually before regenerating")
rows = helpers["read_archive"](archive)
groups = defaultdict(list)
for patient in rows["patients"]:
    key = (patient["first_name"].casefold().strip(), patient["last_name"].casefold().strip(),
           patient["date_of_birth"])
    groups[key].append(patient)
matches = [patient for group in groups.values() if len(group) > 1 for patient in group]
fd = os.open(output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
with os.fdopen(fd, "w", newline="", encoding="utf-8") as stream:
    writer = csv.writer(stream)
    writer.writerow(("source_patient_id", "first_name", "middle_name", "last_name",
                     "date_of_birth", "phone", "national_id"))
    for patient in matches:
        writer.writerow(tuple(patient[field] for field in
                              ("id", "first_name", "middle_name", "last_name",
                               "date_of_birth", "phone", "national_id")))
print(f"Wrote {len(matches)} candidate rows to a private CSV. Review it locally; do not attach it to chat.")
