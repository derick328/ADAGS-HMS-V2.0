CREATE TABLE encounter_change_request (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    encounter_id UUID NOT NULL REFERENCES encounter(id),
    department_id UUID NOT NULL REFERENCES department(id),
    requested_by UUID NOT NULL REFERENCES app_user(id),
    expected_version INTEGER NOT NULL,
    from_state TEXT NOT NULL,
    from_provider_id UUID REFERENCES app_user(id),
    target_state TEXT CHECK (target_state IN ('AWAITING_CONSULT', 'IN_CONSULT', 'AWAITING_RESULTS')),
    target_provider_id UUID REFERENCES app_user(id),
    reason TEXT NOT NULL CHECK (length(trim(reason)) >= 10),
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
    decided_by UUID REFERENCES app_user(id),
    decision_note TEXT,
    decided_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (target_state IS NOT NULL OR target_provider_id IS NOT NULL),
    CHECK ((status = 'PENDING') = (decided_at IS NULL))
);
CREATE UNIQUE INDEX encounter_change_one_pending ON encounter_change_request(encounter_id) WHERE status='PENDING';
CREATE INDEX encounter_change_requester ON encounter_change_request(requested_by, created_at DESC);
CREATE INDEX encounter_change_department ON encounter_change_request(department_id, status, created_at DESC);
