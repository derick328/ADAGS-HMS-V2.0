CREATE TABLE consultation_return_screening (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    encounter_id UUID NOT NULL UNIQUE REFERENCES encounter(id),
    source_encounter_id UUID NOT NULL REFERENCES encounter(id),
    source_record_id UUID NOT NULL REFERENCES consultation_record(id),
    source_provider_id UUID NOT NULL REFERENCES app_user(id),
    source_category TEXT NOT NULL CHECK (source_category IN
        ('CONSULT_CLINICAL_OFFICER', 'CONSULT_GENERAL', 'CONSULT_SPECIALIST')),
    source_completed_at TIMESTAMPTZ NOT NULL,
    same_problem BOOLEAN NOT NULL,
    recorded_by UUID NOT NULL REFERENCES app_user(id),
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (encounter_id <> source_encounter_id)
);
CREATE UNIQUE INDEX consultation_return_one_free_per_source
    ON consultation_return_screening (source_record_id) WHERE same_problem;
CREATE INDEX consultation_return_screening_source ON consultation_return_screening (source_encounter_id);
