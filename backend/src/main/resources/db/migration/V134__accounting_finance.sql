-- Finance categories are independent of clinical departments. Keep the item mapping
-- and the invoice-line snapshot separate so catalogue edits cannot rewrite history.
CREATE TABLE financial_item_mapping (
    service_item_id UUID PRIMARY KEY REFERENCES service_item(id),
    department TEXT NOT NULL CHECK (department IN ('PHARMACY','LABORATORY','SURGERY_PROCEDURES','WARDS','CONSULTATION_CLINICS')),
    changed_by UUID REFERENCES app_user(id),
    changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE invoice_line ADD COLUMN financial_department TEXT
    CHECK (financial_department IN ('PHARMACY','LABORATORY','SURGERY_PROCEDURES','WARDS','CONSULTATION_CLINICS'));
CREATE OR REPLACE FUNCTION financial_department_for_item(p_item UUID) RETURNS TEXT LANGUAGE sql STABLE AS $$
    SELECT COALESCE(m.department, CASE s.category
        WHEN 'PHARMACY' THEN 'PHARMACY' WHEN 'LAB' THEN 'LABORATORY'
        WHEN 'PROCEDURE' THEN 'SURGERY_PROCEDURES' WHEN 'WARD' THEN 'WARDS'
        WHEN 'CONSULTATION' THEN 'CONSULTATION_CLINICS' ELSE NULL END)
    FROM service_item s LEFT JOIN financial_item_mapping m ON m.service_item_id=s.id WHERE s.id=p_item
$$;
CREATE OR REPLACE FUNCTION snapshot_financial_department() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.financial_department IS NULL THEN
        NEW.financial_department := financial_department_for_item(NEW.service_item_id);
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER invoice_line_financial_department BEFORE INSERT ON invoice_line
    FOR EACH ROW EXECUTE FUNCTION snapshot_financial_department();
UPDATE invoice_line SET financial_department=financial_department_for_item(service_item_id)
    WHERE financial_department IS NULL;
CREATE INDEX idx_invoice_line_financial_department ON invoice_line(financial_department);

-- One procurement record per external receipt line. NULL cost means unknown,
-- never zero. This ledger is derived from receipt snapshots, not current prices.
CREATE TABLE financial_procurement (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    receipt_line_id UUID NOT NULL UNIQUE REFERENCES stock_receipt_line(id),
    department TEXT NOT NULL CHECK (department IN ('PHARMACY','LABORATORY')),
    cost_minor BIGINT CHECK (cost_minor >= 0),
    costing_status TEXT NOT NULL CHECK (costing_status IN ('COSTED','PENDING_COST')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((cost_minor IS NULL) = (costing_status = 'PENDING_COST'))
);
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
            costing_status=EXCLUDED.costing_status;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER stock_receipt_financial_procurement AFTER INSERT OR UPDATE OF accepted_cost_minor
    ON stock_receipt_line FOR EACH ROW EXECUTE FUNCTION sync_financial_procurement();
INSERT INTO financial_procurement(receipt_line_id,department,cost_minor,costing_status)
SELECT l.id,CASE WHEN s.type='LAB' THEN 'LABORATORY' ELSE 'PHARMACY' END,
       l.accepted_cost_minor,CASE WHEN l.accepted_cost_minor IS NULL THEN 'PENDING_COST' ELSE 'COSTED' END
FROM stock_receipt_line l JOIN stock_receipt r ON r.id=l.receipt_id JOIN store s ON s.id=r.store_id
WHERE s.type='MAIN_PHARMACY' OR (s.type='LAB' AND r.stock_source='SUPPLIER')
ON CONFLICT (receipt_line_id) DO NOTHING;

ALTER TABLE expense ADD COLUMN financial_department TEXT NOT NULL DEFAULT 'GENERAL'
    CHECK (financial_department IN ('PHARMACY','LABORATORY','SURGERY_PROCEDURES','WARDS','CONSULTATION_CLINICS','GENERAL'));
ALTER TABLE expense ADD COLUMN facility_id UUID REFERENCES facility(id);
-- Historical expenses can be assigned only when this database has one facility.
UPDATE expense SET facility_id=(SELECT id FROM facility LIMIT 1)
WHERE (SELECT count(*) FROM facility)=1;
CREATE TABLE financial_month (
    facility_id UUID NOT NULL REFERENCES facility(id),
    month_start DATE NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING_REVIEW' CHECK (status IN ('OPEN','PENDING_REVIEW','CLOSED')),
    reviewed_by UUID REFERENCES app_user(id),
    reviewed_at TIMESTAMPTZ,
    closed_by UUID REFERENCES app_user(id),
    closed_at TIMESTAMPTZ,
    finalized_net_profit_minor BIGINT,
    PRIMARY KEY(facility_id,month_start),
    CHECK (extract(day from month_start)=1),
    CHECK (status <> 'CLOSED' OR (closed_by IS NOT NULL AND finalized_net_profit_minor IS NOT NULL))
);
INSERT INTO permission(code,module,description,is_clinical) VALUES
    ('FINANCIAL_MAPPING_MANAGE','finance','Manage financial department mappings',FALSE),
    ('FINANCIAL_COST_UPDATE','finance','Review missing procurement costs',FALSE),
    ('FINANCIAL_MONTH_REVIEW','finance','Review monthly financial reports',FALSE)
ON CONFLICT (code) DO NOTHING;
INSERT INTO role_permission(role_id,permission_id)
SELECT r.id,p.id FROM role r CROSS JOIN permission p
WHERE r.code IN ('ADMIN','ACCOUNTANT') AND p.code IN
    ('FINANCIAL_MAPPING_MANAGE','FINANCIAL_COST_UPDATE','FINANCIAL_MONTH_REVIEW')
ON CONFLICT DO NOTHING;
