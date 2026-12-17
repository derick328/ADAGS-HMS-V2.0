-- V134 is immutable. Corrections retain receipt snapshots and an append-only history.
CREATE TABLE financial_procurement_cost_change (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    procurement_id UUID NOT NULL REFERENCES financial_procurement(id),
    previous_unit_cost_minor BIGINT,
    corrected_unit_cost_minor BIGINT NOT NULL CHECK (corrected_unit_cost_minor >= 0),
    previous_total_cost_minor BIGINT,
    corrected_total_cost_minor BIGINT NOT NULL CHECK (corrected_total_cost_minor >= 0),
    reason TEXT NOT NULL CHECK (length(btrim(reason)) >= 5),
    corrected_by UUID NOT NULL REFERENCES app_user(id),
    corrected_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_financial_procurement_cost_change ON financial_procurement_cost_change(procurement_id, corrected_at DESC);

-- A later stock receipt amendment may update the original cost, but may not
-- silently replace an explicitly reviewed financial correction.
CREATE OR REPLACE FUNCTION sync_financial_procurement() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_type TEXT; v_source TEXT;
BEGIN
    SELECT s.type,r.stock_source INTO v_type,v_source FROM stock_receipt r
        JOIN store s ON s.id=r.store_id WHERE r.id=NEW.receipt_id;
    IF v_type='MAIN_PHARMACY' OR (v_type='LAB' AND v_source='SUPPLIER') THEN
        INSERT INTO financial_procurement(receipt_line_id,department,cost_minor,costing_status)
        VALUES (NEW.id,CASE WHEN v_type='LAB' THEN 'LABORATORY' ELSE 'PHARMACY' END,
                NEW.accepted_cost_minor,CASE WHEN NEW.accepted_cost_minor IS NULL THEN 'PENDING_COST' ELSE 'COSTED' END)
        ON CONFLICT (receipt_line_id) DO UPDATE SET cost_minor=EXCLUDED.cost_minor,
            costing_status=EXCLUDED.costing_status
        WHERE NOT EXISTS (SELECT 1 FROM financial_procurement_cost_change c
                          WHERE c.procurement_id=financial_procurement.id);
    END IF;
    RETURN NEW;
END $$;

-- Snapshot the clinical clinic at charge creation. A clinic follow-up plan is
-- patient-specific; the reporting label and department are copied to the line.
ALTER TABLE invoice_line ADD COLUMN financial_clinic_department_id UUID REFERENCES department(id);
ALTER TABLE invoice_line ADD COLUMN financial_clinic_name TEXT;
CREATE OR REPLACE FUNCTION snapshot_financial_department() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.financial_department IS NULL THEN
        NEW.financial_department := financial_department_for_item(NEW.service_item_id);
    END IF;
    IF NEW.financial_department='CONSULTATION_CLINICS' THEN
        SELECT e.department_id,coalesce(c.clinic_name,d.name)
        INTO NEW.financial_clinic_department_id,NEW.financial_clinic_name
        FROM invoice i JOIN encounter e ON e.id=i.encounter_id
        JOIN department d ON d.id=e.department_id
        LEFT JOIN appointment a ON a.attended_encounter_id=e.id
        LEFT JOIN clinic_follow_up c ON c.id=a.clinic_follow_up_id
        WHERE i.id=NEW.invoice_id;
    ELSE
        NEW.financial_clinic_department_id := NULL;
        NEW.financial_clinic_name := NULL;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER invoice_line_financial_department_correction BEFORE UPDATE OF financial_department ON invoice_line
    FOR EACH ROW EXECUTE FUNCTION snapshot_financial_department();
UPDATE invoice_line l SET financial_clinic_department_id=e.department_id,
    financial_clinic_name=coalesce(c.clinic_name,d.name)
FROM invoice i JOIN encounter e ON e.id=i.encounter_id
JOIN department d ON d.id=e.department_id
LEFT JOIN appointment a ON a.attended_encounter_id=e.id
LEFT JOIN clinic_follow_up c ON c.id=a.clinic_follow_up_id
WHERE l.invoice_id=i.id AND l.financial_department='CONSULTATION_CLINICS'
  AND l.financial_clinic_department_id IS NULL;
CREATE INDEX idx_financial_clinic_lines ON invoice_line(financial_clinic_department_id, financial_clinic_name)
    WHERE financial_department='CONSULTATION_CLINICS';

ALTER TABLE financial_month ADD COLUMN tax_status TEXT NOT NULL DEFAULT 'PENDING_CALCULATION'
    CHECK (tax_status IN ('PENDING_CALCULATION','FINALIZED'));
ALTER TABLE financial_month ADD CONSTRAINT chk_financial_month_tax_closed
    CHECK (status <> 'CLOSED' OR tax_status='FINALIZED');
CREATE TABLE financial_month_review (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    facility_id UUID NOT NULL,
    month_start DATE NOT NULL,
    reviewed_by UUID NOT NULL REFERENCES app_user(id),
    reviewed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    pending_cost_count BIGINT NOT NULL,
    unclassified_revenue_count BIGINT NOT NULL,
    unassigned_expense_count BIGINT NOT NULL,
    unresolved_adjustment_count BIGINT NOT NULL,
    note TEXT NOT NULL,
    FOREIGN KEY(facility_id,month_start) REFERENCES financial_month(facility_id,month_start)
);
CREATE INDEX idx_financial_month_review_period ON financial_month_review(facility_id,month_start,reviewed_at DESC);

CREATE TABLE financial_mapping_change (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    service_item_id UUID NOT NULL REFERENCES service_item(id),
    previous_department TEXT,
    corrected_department TEXT NOT NULL,
    reason TEXT NOT NULL CHECK (length(btrim(reason)) >= 5),
    changed_by UUID NOT NULL REFERENCES app_user(id),
    changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_financial_mapping_change_item ON financial_mapping_change(service_item_id,changed_at DESC);
CREATE TABLE financial_department_correction (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_line_id UUID NOT NULL REFERENCES invoice_line(id),
    previous_department TEXT,
    corrected_department TEXT NOT NULL,
    reason TEXT NOT NULL CHECK (length(btrim(reason)) >= 5),
    corrected_by UUID NOT NULL REFERENCES app_user(id),
    corrected_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_financial_department_correction_line ON financial_department_correction(invoice_line_id,corrected_at DESC);
CREATE OR REPLACE FUNCTION prevent_financial_correction_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Financial correction history is append-only';
END $$;
CREATE TRIGGER financial_cost_history_immutable BEFORE UPDATE OR DELETE ON financial_procurement_cost_change
FOR EACH ROW EXECUTE FUNCTION prevent_financial_correction_history_mutation();
CREATE TRIGGER financial_mapping_history_immutable BEFORE UPDATE OR DELETE ON financial_mapping_change
FOR EACH ROW EXECUTE FUNCTION prevent_financial_correction_history_mutation();
CREATE TRIGGER financial_department_history_immutable BEFORE UPDATE OR DELETE ON financial_department_correction
FOR EACH ROW EXECUTE FUNCTION prevent_financial_correction_history_mutation();
CREATE TRIGGER financial_month_review_immutable BEFORE UPDATE OR DELETE ON financial_month_review
FOR EACH ROW EXECUTE FUNCTION prevent_financial_correction_history_mutation();

-- Collection and refund are dated when cash moves. This prevents a later
-- refund from rewriting the month in which the original payment arrived.
CREATE VIEW financial_collection_event AS
SELECT pa.id,pa.invoice_line_id,p.received_at occurred_at,
       pa.amount_minor signed_amount_minor,'COLLECTION' event_type
FROM payment_allocation pa JOIN payment p ON p.id=pa.payment_id
WHERE p.status='SETTLED'
UNION ALL
SELECT r.id,pa.invoice_line_id,r.decided_at,-r.amount_minor,'REFUND'
FROM refund r JOIN payment_allocation pa ON pa.id=r.payment_allocation_id
JOIN payment p ON p.id=pa.payment_id
WHERE r.status='APPLIED' AND p.status='SETTLED';
