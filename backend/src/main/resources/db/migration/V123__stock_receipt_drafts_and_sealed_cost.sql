CREATE TABLE stock_receipt_draft (
    id UUID PRIMARY KEY,
    store_id UUID NOT NULL REFERENCES store(id),
    owner_id UUID NOT NULL REFERENCES app_user(id),
    form_state JSONB NOT NULL,
    revision BIGINT NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_stock_receipt_draft_owner ON stock_receipt_draft(owner_id, updated_at DESC);

ALTER TABLE stock_batch ADD COLUMN sealed_package_cost_minor BIGINT
    CHECK (sealed_package_cost_minor >= 0);
ALTER TABLE dispense_line ADD COLUMN total_cost_amount_minor BIGINT
    CHECK (total_cost_amount_minor >= 0);
UPDATE dispense_line SET total_cost_amount_minor = quantity * unit_cost_amount_minor
WHERE cost_known AND quantity * unit_cost_amount_minor = trunc(quantity * unit_cost_amount_minor);
