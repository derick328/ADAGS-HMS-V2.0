-- A selling rule is independent of the physical packaging conversion.
-- Existing medicines have no rule and continue to sell by base unit.
CREATE TABLE medicine_supply_rule (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    item_id UUID NOT NULL REFERENCES item(id),
    packaging_id UUID NOT NULL REFERENCES medicine_packaging(id),
    mode VARCHAR(20) NOT NULL CHECK (mode IN ('PACK_ONLY', 'PILLS_OR_PACKS')),
    status VARCHAR(20) NOT NULL DEFAULT 'PROPOSED'
        CHECK (status IN ('PROPOSED', 'APPROVED', 'SUPERSEDED', 'REJECTED')),
    reason TEXT NOT NULL,
    proposed_by UUID NOT NULL REFERENCES app_user(id),
    proposed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    reviewed_by UUID REFERENCES app_user(id),
    reviewed_at TIMESTAMPTZ,
    rejection_reason TEXT,
    pack_service_code VARCHAR(100)
);
CREATE UNIQUE INDEX uq_medicine_supply_rule_pending ON medicine_supply_rule(item_id)
    WHERE status = 'PROPOSED';
CREATE UNIQUE INDEX uq_medicine_supply_rule_approved ON medicine_supply_rule(item_id)
    WHERE status = 'APPROVED';

-- Keep treatment units separate from the physical units owed to the patient.
ALTER TABLE prescription_line ADD COLUMN treatment_quantity NUMERIC(20,6);
ALTER TABLE prescription_line ADD COLUMN supply_mode VARCHAR(20);
ALTER TABLE prescription_line ADD COLUMN supply_packaging_id UUID;
ALTER TABLE prescription_line ADD COLUMN supply_factor NUMERIC(20,6);
ALTER TABLE prescription_line ADD COLUMN supply_unit_price_minor BIGINT;
UPDATE prescription_line SET treatment_quantity = quantity_prescribed, supply_mode = 'PILL', supply_factor = 1;
