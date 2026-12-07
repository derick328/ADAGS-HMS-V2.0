-- The reference quantity is a high-water mark of usable stock immediately
-- after a confirmed receipt. It is derived from the stock ledger, never a
-- replacement for stock_balance.
CREATE TABLE pharmacy_stock_alert_setting (
    item_id UUID NOT NULL REFERENCES item(id),
    store_id UUID NOT NULL REFERENCES store(id),
    reference_quantity NUMERIC(20,6),
    minimum_quantity NUMERIC(20,6),
    updated_by UUID REFERENCES app_user(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (item_id, store_id),
    CONSTRAINT ck_stock_alert_reference_positive CHECK (reference_quantity IS NULL OR reference_quantity > 0),
    CONSTRAINT ck_stock_alert_minimum_nonnegative CHECK (minimum_quantity IS NULL OR minimum_quantity >= 0)
);

CREATE INDEX idx_pharmacy_stock_alert_setting_store ON pharmacy_stock_alert_setting (store_id, item_id);
CREATE INDEX idx_stock_balance_store_item ON stock_balance (store_id, item_id);
