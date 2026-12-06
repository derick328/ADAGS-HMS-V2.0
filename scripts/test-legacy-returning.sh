#!/usr/bin/env bash
# Run the targeted historical-visit and clinical-history integration tests.
set -euo pipefail
project_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$project_root/backend"
./gradlew test \
  --tests com.adags.modules.reporting.PatientPresenceIntegrationTest \
  --tests com.adags.modules.reporting.LegacyClinicalHistoryIntegrationTest
