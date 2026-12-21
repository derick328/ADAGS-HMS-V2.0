CREATE TABLE pharmacy_direct_supply_proposal (
    id UUID PRIMARY KEY,
    facility_id UUID NOT NULL REFERENCES facility(id),
    item_id UUID NOT NULL,
    enabled BOOLEAN NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
    proposed_by UUID NOT NULL REFERENCES app_user(id),
    proposed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    reviewed_by UUID REFERENCES app_user(id),
    reviewed_at TIMESTAMPTZ,
    review_note TEXT,
    CHECK ((status = 'PENDING' AND reviewed_by IS NULL AND reviewed_at IS NULL)
        OR (status <> 'PENDING' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);
CREATE UNIQUE INDEX pharmacy_direct_supply_one_pending
    ON pharmacy_direct_supply_proposal(facility_id, item_id) WHERE status = 'PENDING';
CREATE INDEX pharmacy_direct_supply_proposal_queue
    ON pharmacy_direct_supply_proposal(facility_id, status, proposed_at);

INSERT INTO permission(code, module, description, is_clinical) VALUES
('PHARMACY_DIRECT_SUPPLY_PROPOSE', 'pharmacy', 'Propose direct supply list changes', FALSE),
('PHARMACY_DIRECT_SUPPLY_APPROVE', 'pharmacy', 'Review direct supply list proposals', FALSE);
INSERT INTO role_permission(role_id, permission_id)
SELECT r.id, p.id FROM role r JOIN permission p ON p.code = 'PHARMACY_DIRECT_SUPPLY_PROPOSE'
WHERE r.code IN ('PHARMACIST', 'PHARMACY_LEAD');
INSERT INTO role_permission(role_id, permission_id)
SELECT r.id, p.id FROM role r JOIN permission p ON p.code = 'PHARMACY_DIRECT_SUPPLY_APPROVE'
WHERE r.code = 'ADMIN';
