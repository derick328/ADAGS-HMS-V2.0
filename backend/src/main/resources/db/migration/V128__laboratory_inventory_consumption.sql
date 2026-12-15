-- Laboratory stock uses the existing item, store, batch, balance and movement ledger.
ALTER TABLE stock_movement DROP CONSTRAINT IF EXISTS stock_movement_movement_type_check;
ALTER TABLE stock_movement ADD CONSTRAINT stock_movement_movement_type_check
    CHECK (movement_type IN ('RECEIPT','DISPENSE','TRANSFER_OUT','TRANSFER_IN',
                            'ADJUSTMENT','WASTAGE','WRITE_OFF','RETURN','LAB_CONSUMPTION'));

-- A non-expiring laboratory supply has no manufactured expiry date to invent.
ALTER TABLE stock_batch ALTER COLUMN expiry_date DROP NOT NULL;
ALTER TABLE stock_batch ALTER COLUMN supplier_id DROP NOT NULL;
ALTER TABLE stock_receipt ALTER COLUMN supplier_id DROP NOT NULL;
ALTER TABLE stock_receipt ALTER COLUMN invoice_number DROP NOT NULL;
ALTER TABLE stock_receipt ALTER COLUMN invoice_date DROP NOT NULL;
ALTER TABLE stock_receipt_line ALTER COLUMN expiry_date DROP NOT NULL;
ALTER TABLE stock_receipt_line ALTER COLUMN ordered_quantity TYPE NUMERIC(20,6);
ALTER TABLE stock_receipt_line ALTER COLUMN received_quantity TYPE NUMERIC(20,6);
ALTER TABLE stock_receipt_line ALTER COLUMN accepted_quantity TYPE NUMERIC(20,6);
ALTER TABLE stock_receipt_line ALTER COLUMN rejected_quantity TYPE NUMERIC(20,6);
ALTER TABLE stock_receipt_line ALTER COLUMN missing_quantity TYPE NUMERIC(20,6);
ALTER TABLE stock_receipt ADD COLUMN stock_source TEXT;
ALTER TABLE stock_receipt ADD COLUMN source_name TEXT;
ALTER TABLE lab_stock_request ADD COLUMN received_quantity NUMERIC(20,6) NOT NULL DEFAULT 0
    CHECK (received_quantity >= 0 AND received_quantity <= released_quantity);
CREATE TABLE lab_stock_request_receipt (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id UUID NOT NULL REFERENCES lab_stock_request(id),
    idempotency_key TEXT NOT NULL UNIQUE,
    quantity NUMERIC(20,6) NOT NULL CHECK (quantity >= 0),
    discrepancy_note TEXT,
    received_by UUID NOT NULL REFERENCES app_user(id),
    received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_lab_stock_request_receipt_request ON lab_stock_request_receipt(request_id);

CREATE TABLE lab_item_profile (
    item_id UUID PRIMARY KEY REFERENCES item(id),
    description TEXT,
    receiving_unit TEXT NOT NULL,
    base_units_per_package NUMERIC(20,6) NOT NULL CHECK (base_units_per_package > 0),
    storage_requirements TEXT,
    updated_by UUID NOT NULL REFERENCES app_user(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE lab_item_test (
    item_id UUID NOT NULL REFERENCES item(id),
    lab_test_id UUID NOT NULL REFERENCES lab_test(id),
    default_quantity NUMERIC(20,6) CHECK (default_quantity > 0),
    updated_by UUID NOT NULL REFERENCES app_user(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (item_id, lab_test_id)
);
CREATE INDEX idx_lab_item_test_test ON lab_item_test(lab_test_id);

CREATE TABLE lab_consumption_event (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idempotency_key TEXT NOT NULL UNIQUE,
    request_fingerprint TEXT NOT NULL,
    store_id UUID NOT NULL REFERENCES store(id),
    lab_order_id UUID REFERENCES lab_order(id),
    specimen_id UUID REFERENCES specimen(id),
    result_id UUID REFERENCES lab_result(id),
    category TEXT NOT NULL CHECK (category IN ('TEST','GENERAL','WASTAGE','NONE_USED')),
    reason TEXT,
    actor_id UUID NOT NULL REFERENCES app_user(id),
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((category IN ('TEST','NONE_USED') AND lab_order_id IS NOT NULL AND specimen_id IS NOT NULL)
        OR (category NOT IN ('TEST','NONE_USED') AND lab_order_id IS NULL AND specimen_id IS NULL)),
    CHECK (category NOT IN ('GENERAL','WASTAGE') OR nullif(btrim(reason), '') IS NOT NULL)
);
CREATE INDEX idx_lab_consumption_event_order ON lab_consumption_event(lab_order_id, specimen_id);
CREATE UNIQUE INDEX uq_lab_consumption_attempt ON lab_consumption_event(specimen_id)
    WHERE category IN ('TEST','NONE_USED');
CREATE INDEX idx_lab_consumption_event_store_time ON lab_consumption_event(store_id, occurred_at DESC);

CREATE TABLE lab_consumption_line (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID NOT NULL REFERENCES lab_consumption_event(id),
    item_id UUID NOT NULL REFERENCES item(id),
    batch_id UUID NOT NULL REFERENCES stock_batch(id),
    movement_id UUID NOT NULL UNIQUE REFERENCES stock_movement(id),
    quantity NUMERIC(20,6) NOT NULL CHECK (quantity > 0),
    item_name TEXT NOT NULL,
    item_code TEXT NOT NULL,
    unit TEXT NOT NULL,
    batch_number TEXT NOT NULL,
    lab_test_id UUID REFERENCES lab_test(id),
    lab_test_name TEXT,
    note TEXT,
    remaining_quantity NUMERIC(20,6) NOT NULL CHECK (remaining_quantity >= 0)
);
CREATE INDEX idx_lab_consumption_line_event ON lab_consumption_line(event_id);
CREATE INDEX idx_lab_consumption_line_item ON lab_consumption_line(item_id);
ALTER TABLE lab_result_reagent ADD COLUMN lab_consumption_line_id UUID UNIQUE REFERENCES lab_consumption_line(id);

INSERT INTO permission(code,module,description,is_clinical) VALUES
 ('LAB_STOCK_VIEW','inventory','View laboratory stock',FALSE),
 ('LAB_ITEM_MANAGE','inventory','Register laboratory inventory items for approval',FALSE),
 ('LAB_STOCK_RECEIPT_CREATE','inventory','Record laboratory stock receipts',FALSE),
 ('LAB_ITEM_ASSOCIATE','inventory','Manage laboratory item and test associations',FALSE),
 ('LAB_CONSUMPTION_RECORD','inventory','Record laboratory stock consumption',FALSE),
 ('LAB_WASTAGE_RECORD','inventory','Record laboratory wastage',FALSE),
 ('LAB_INVENTORY_REPORT','inventory','View laboratory inventory reports',FALSE),
 ('LAB_INVENTORY_EXPORT','inventory','Export laboratory inventory reports',FALSE)
ON CONFLICT (code) DO NOTHING;
INSERT INTO role_permission(role_id,permission_id)
SELECT r.id,p.id FROM role r CROSS JOIN permission p
WHERE (r.code='LAB_TECHNICIAN' AND p.code IN ('LAB_STOCK_VIEW','LAB_ITEM_MANAGE','LAB_STOCK_RECEIPT_CREATE','LAB_ITEM_ASSOCIATE','LAB_CONSUMPTION_RECORD','LAB_WASTAGE_RECORD','STOCK_ADJUST_REQUEST'))
   OR (r.code='ADMIN' AND p.code IN ('LAB_STOCK_VIEW','LAB_ITEM_ASSOCIATE','LAB_INVENTORY_REPORT','LAB_INVENTORY_EXPORT'))
ON CONFLICT DO NOTHING;
