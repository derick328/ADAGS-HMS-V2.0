CREATE TABLE medicine_suggestion (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    medicine_name TEXT NOT NULL,
    details TEXT NOT NULL,
    suggested_by UUID NOT NULL REFERENCES app_user(id),
    suggested_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_medicine_suggestion_at ON medicine_suggestion (suggested_at DESC);
