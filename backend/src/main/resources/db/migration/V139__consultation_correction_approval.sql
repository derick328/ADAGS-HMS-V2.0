CREATE TABLE consultation_correction_request (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    consultation_record_id UUID NOT NULL REFERENCES consultation_record(id),
    encounter_id UUID NOT NULL REFERENCES encounter(id),
    department_id UUID NOT NULL REFERENCES department(id),
    requested_by UUID NOT NULL REFERENCES app_user(id),
    reason TEXT NOT NULL CHECK (length(trim(reason)) >= 10),
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'USED')),
    decided_by UUID REFERENCES app_user(id),
    decision_note TEXT,
    decided_at TIMESTAMPTZ,
    correction_record_id UUID UNIQUE REFERENCES consultation_record(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((status = 'PENDING') = (decided_at IS NULL)),
    CHECK ((status = 'USED') = (correction_record_id IS NOT NULL))
);
CREATE UNIQUE INDEX consultation_correction_one_active
    ON consultation_correction_request(consultation_record_id)
    WHERE status IN ('PENDING', 'APPROVED');
CREATE INDEX consultation_correction_requester
    ON consultation_correction_request(requested_by, created_at DESC);
CREATE INDEX consultation_correction_department
    ON consultation_correction_request(department_id, status, created_at DESC);
