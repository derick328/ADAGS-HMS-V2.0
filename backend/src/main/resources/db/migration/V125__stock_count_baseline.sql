ALTER TABLE stock_adjustment ADD COLUMN expected_quantity NUMERIC(18,6);
ALTER TABLE stock_adjustment ADD COLUMN expected_store_total NUMERIC(18,6);
ALTER TABLE stock_adjustment ALTER COLUMN quantity_delta TYPE NUMERIC(18,6);
ALTER TABLE stock_adjustment ADD CONSTRAINT stock_adjustment_expected_quantity_nonnegative
    CHECK (expected_quantity IS NULL OR expected_quantity >= 0);
ALTER TABLE stock_adjustment ADD CONSTRAINT stock_adjustment_expected_store_total_nonnegative
    CHECK (expected_store_total IS NULL OR expected_store_total >= 0);

INSERT INTO role_permission (role_id, permission_id)
SELECT r.id, p.id FROM role r CROSS JOIN permission p
WHERE r.code = 'ADMIN' AND p.code IN ('STOCK_WRITE_OFF_APPROVE', 'STOCK_READ')
ON CONFLICT DO NOTHING;
