CREATE TABLE custom_dosage_form (
    code TEXT PRIMARY KEY CHECK (code ~ '^[A-Z][A-Z0-9_]{1,79}$'),
    label TEXT NOT NULL CHECK (length(trim(label)) BETWEEN 2 AND 80),
    created_by UUID NOT NULL REFERENCES app_user(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
