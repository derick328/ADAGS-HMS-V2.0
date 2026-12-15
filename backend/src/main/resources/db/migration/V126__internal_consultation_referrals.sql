-- Each clinician writes a separate consultation record within the visit.
DROP INDEX idx_diagnosis_one_primary;
CREATE UNIQUE INDEX idx_diagnosis_one_primary ON diagnosis (consultation_record_id)
    WHERE is_primary AND voided_at IS NULL;

CREATE TABLE consultation_referral (
    id UUID PRIMARY KEY,
    encounter_id UUID NOT NULL REFERENCES encounter(id),
    facility_id UUID NOT NULL REFERENCES facility(id),
    source_record_id UUID NOT NULL UNIQUE,
    source_provider_id UUID NOT NULL REFERENCES app_user(id),
    destination_provider_id UUID NOT NULL REFERENCES app_user(id),
    source_category TEXT NOT NULL CHECK (source_category IN
        ('CONSULT_CLINICAL_OFFICER', 'CONSULT_GENERAL', 'CONSULT_SPECIALIST')),
    destination_category TEXT NOT NULL CHECK (destination_category IN
        ('CONSULT_CLINICAL_OFFICER', 'CONSULT_GENERAL', 'CONSULT_SPECIALIST')),
    reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
    invoice_line_id UUID,
    referred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (source_provider_id <> destination_provider_id),
    CHECK ((source_category = 'CONSULT_CLINICAL_OFFICER' AND destination_category = 'CONSULT_CLINICAL_OFFICER')
        OR (source_category = 'CONSULT_CLINICAL_OFFICER' AND destination_category = 'CONSULT_GENERAL')
        OR destination_category = 'CONSULT_SPECIALIST' AND source_category IN
            ('CONSULT_CLINICAL_OFFICER', 'CONSULT_GENERAL', 'CONSULT_SPECIALIST')
        OR source_category = 'CONSULT_GENERAL' AND destination_category = 'CONSULT_GENERAL'),
    CHECK ((invoice_line_id IS NOT NULL) =
        (destination_category = 'CONSULT_SPECIALIST' OR
         source_category = 'CONSULT_CLINICAL_OFFICER' AND destination_category = 'CONSULT_GENERAL'))
);
CREATE INDEX idx_consultation_referral_encounter ON consultation_referral (encounter_id, referred_at DESC);
