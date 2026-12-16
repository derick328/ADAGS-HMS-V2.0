-- Direct pharmacist configuration records its creator in approved_by because
-- approved packaging must have an actor and timestamp. The flag distinguishes
-- this from an older proposal that still requires a second reviewer.
ALTER TABLE medicine_packaging
    ADD COLUMN configured_directly BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
DECLARE old_constraint TEXT;
BEGIN
    SELECT conname INTO old_constraint
    FROM pg_constraint
    WHERE conrelid = 'medicine_packaging'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%approved_by <> proposed_by%';
    IF old_constraint IS NULL THEN
        RAISE EXCEPTION 'Packaging reviewer constraint was not found';
    END IF;
    EXECUTE format('ALTER TABLE medicine_packaging DROP CONSTRAINT %I', old_constraint);
END $$;

ALTER TABLE medicine_packaging
    ADD CONSTRAINT ck_medicine_packaging_reviewer_or_direct
    CHECK (approved_by IS NULL OR approved_by <> proposed_by OR configured_directly);
