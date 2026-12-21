CREATE TABLE prescription_visit (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id UUID NOT NULL REFERENCES patient(id),
    facility_id UUID NOT NULL REFERENCES facility(id),
    route TEXT NOT NULL CHECK (route IN ('DIRECT_PHARMACY', 'EXTERNAL_DOCUMENT')),
    status TEXT NOT NULL CHECK (status IN ('DOCUMENT_PENDING', 'WAITING_PHARMACY', 'WAITING_PRESCRIBER', 'PRESCRIBED', 'PARTIALLY_FULFILLED', 'COMPLETED', 'DECLINED', 'CANCELLED')),
    assigned_prescriber_id UUID REFERENCES app_user(id),
    document_object_key TEXT,
    document_content_type TEXT,
    pregnancy_status TEXT CHECK (pregnancy_status IN ('YES', 'NO', 'UNKNOWN')),
    created_by UUID NOT NULL REFERENCES app_user(id),
    declined_reason TEXT,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (route <> 'EXTERNAL_DOCUMENT' OR assigned_prescriber_id IS NOT NULL),
    CHECK (status <> 'WAITING_PRESCRIBER' OR document_object_key IS NOT NULL),
    CHECK (status <> 'DECLINED' OR declined_reason IS NOT NULL)
);
CREATE INDEX prescription_visit_reception_queue ON prescription_visit(facility_id, status, created_at);
CREATE INDEX prescription_visit_prescriber_queue ON prescription_visit(assigned_prescriber_id, status, created_at);
CREATE UNIQUE INDEX prescription_visit_one_active ON prescription_visit(patient_id, facility_id)
    WHERE status NOT IN ('COMPLETED', 'DECLINED', 'CANCELLED');

CREATE TABLE pharmacy_direct_supply_allowlist (
    facility_id UUID NOT NULL REFERENCES facility(id),
    item_id UUID NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    reason TEXT NOT NULL,
    updated_by UUID NOT NULL REFERENCES app_user(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (facility_id, item_id)
);
CREATE TABLE pharmacy_direct_supply_decision (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    facility_id UUID NOT NULL REFERENCES facility(id),
    item_id UUID NOT NULL,
    enabled BOOLEAN NOT NULL,
    reason TEXT NOT NULL,
    decided_by UUID NOT NULL REFERENCES app_user(id),
    decided_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX pharmacy_direct_supply_decision_history ON pharmacy_direct_supply_decision(facility_id,item_id,decided_at DESC);

ALTER TABLE prescription_order ALTER COLUMN encounter_id DROP NOT NULL;
ALTER TABLE tat_workflow_event ALTER COLUMN encounter_id DROP NOT NULL;
ALTER TABLE prescription_order ALTER COLUMN prescribed_by DROP NOT NULL;
ALTER TABLE prescription_order ADD COLUMN prescription_visit_id UUID REFERENCES prescription_visit(id);
ALTER TABLE prescription_order ADD COLUMN source TEXT NOT NULL DEFAULT 'ENCOUNTER'
    CHECK (source IN ('ENCOUNTER', 'DIRECT_SUPPLY', 'EXTERNAL_DOCUMENT'));
ALTER TABLE prescription_order ADD COLUMN authorized_by UUID REFERENCES app_user(id);
ALTER TABLE prescription_order ADD CONSTRAINT prescription_order_source_valid CHECK (
    (source='ENCOUNTER' AND encounter_id IS NOT NULL AND prescription_visit_id IS NULL AND prescribed_by IS NOT NULL)
    OR (source='EXTERNAL_DOCUMENT' AND encounter_id IS NULL AND prescription_visit_id IS NOT NULL AND prescribed_by IS NOT NULL)
    OR (source='DIRECT_SUPPLY' AND encounter_id IS NULL AND prescription_visit_id IS NOT NULL AND prescribed_by IS NULL AND authorized_by IS NOT NULL)
);
CREATE INDEX prescription_order_visit ON prescription_order(prescription_visit_id);

INSERT INTO permission(code,module,description,is_clinical) VALUES
('PRESCRIPTION_VISIT_CREATE','pharmacy','Route a patient for prescription-only care',FALSE),
('PHARMACY_DIRECT_SUPPLY_CREATE','pharmacy','Authorize direct supply of approved non-prescription medicines',TRUE),
('PHARMACY_DIRECT_SUPPLY_MANAGE','pharmacy','Manage a facility direct supply medicine list',FALSE);
INSERT INTO role_permission(role_id,permission_id)
SELECT r.id,p.id FROM role r JOIN permission p ON p.code='PRESCRIPTION_VISIT_CREATE' WHERE r.code='RECEPTIONIST';
INSERT INTO role_permission(role_id,permission_id)
SELECT r.id,p.id FROM role r JOIN permission p ON p.code='PHARMACY_DIRECT_SUPPLY_CREATE' WHERE r.code='PHARMACIST';
INSERT INTO role(code,name) VALUES ('PHARMACY_LEAD','Pharmacy Lead');
INSERT INTO role_permission(role_id,permission_id)
SELECT r.id,p.id FROM role r JOIN permission p ON p.code IN ('PHARMACY_DIRECT_SUPPLY_MANAGE','STOCK_READ')
WHERE r.code='PHARMACY_LEAD';
