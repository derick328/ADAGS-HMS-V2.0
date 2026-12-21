ALTER TABLE patient ALTER COLUMN date_of_birth DROP NOT NULL;
ALTER TABLE patient ALTER COLUMN gender DROP NOT NULL;

ALTER TABLE patient ADD CONSTRAINT patient_missing_demographics_provisional
    CHECK (date_of_birth IS NOT NULL AND gender IS NOT NULL OR identity_provisional);
