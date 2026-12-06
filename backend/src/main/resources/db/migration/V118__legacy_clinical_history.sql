-- Historical records imported from the former ADAGS installation. These rows
-- are read-only clinical history, not operational encounters or orders: they
-- must never enter queues, billing, stock movements, or current lab alerts.
-- The original UUID plus version prevents duplicate imports; a later
-- correction is an append-only amendment.

CREATE TABLE legacy_patient_link (
    source_system       TEXT NOT NULL,
    source_patient_id   UUID NOT NULL,
    patient_id          UUID NOT NULL REFERENCES patient(id),
    imported_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    imported_by         UUID NOT NULL,
    match_method        TEXT NOT NULL CHECK (match_method IN ('CREATED', 'REVIEWED_MATCH')),
    source_payload      JSONB NOT NULL CHECK (jsonb_typeof(source_payload) = 'object'),
    PRIMARY KEY (source_system, source_patient_id)
);

CREATE INDEX idx_legacy_patient_link_patient ON legacy_patient_link(patient_id);

CREATE TABLE legacy_clinical_record (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_system       TEXT NOT NULL,
    source_table        TEXT NOT NULL CHECK (source_table IN (
                            'appointments', 'triage_assessments', 'medical_records',
                            'lab_requests', 'lab_results', 'prescriptions',
                            'dispensed_items')),
    source_id           UUID NOT NULL,
    source_version      INTEGER NOT NULL DEFAULT 1 CHECK (source_version > 0),
    patient_id          UUID NOT NULL REFERENCES patient(id),
    facility_id         UUID NOT NULL,
    parent_source_table TEXT,
    parent_source_id    UUID,
    occurred_at         TIMESTAMPTZ NOT NULL,
    source_local_at     TIMESTAMP WITHOUT TIME ZONE NOT NULL,
    source_timezone     TEXT NOT NULL DEFAULT 'Africa/Dar_es_Salaam',
    source_status       TEXT,
    author_snapshot     TEXT,
    title               TEXT,
    payload             JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    amends_id           UUID REFERENCES legacy_clinical_record(id),
    amendment_reason    TEXT,
    imported_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    imported_by         UUID NOT NULL,
    UNIQUE (source_system, source_table, source_id, source_version),
    CHECK ((parent_source_table IS NULL) = (parent_source_id IS NULL)),
    CHECK (amends_id IS NULL OR amendment_reason IS NOT NULL)
);

CREATE INDEX idx_legacy_clinical_record_patient_time
    ON legacy_clinical_record(patient_id, occurred_at DESC, id);
CREATE INDEX idx_legacy_clinical_record_parent
    ON legacy_clinical_record(source_system, parent_source_table, parent_source_id);

CREATE FUNCTION reject_legacy_clinical_record_mutation() RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'Historical clinical records are immutable; insert an amendment instead';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_legacy_clinical_record_immutable
    BEFORE UPDATE OR DELETE ON legacy_clinical_record
    FOR EACH ROW EXECUTE FUNCTION reject_legacy_clinical_record_mutation();
