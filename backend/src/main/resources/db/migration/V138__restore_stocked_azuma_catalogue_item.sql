-- DRG0212 was archived and replaced by DRG2055 even though its 30 tablets
-- remained in inventory. Restore the stocked item as the prescribable entry.
-- Do not alter the append-only stock ledger or any batch identity.
DO $$
DECLARE
    old_id uuid;
    new_id uuid;
    replacement_price price_list_entry%ROWTYPE;
BEGIN
    SELECT id INTO old_id FROM service_item
    WHERE code = 'DRG0212' AND archived_at IS NOT NULL;
    SELECT id INTO new_id FROM service_item
    WHERE code = 'DRG2055' AND archived_at IS NULL;

    IF old_id IS NULL OR new_id IS NULL THEN
        RETURN;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM stock_balance sb JOIN item i ON i.id = sb.item_id
        JOIN stock_batch b ON b.id = sb.batch_id
        WHERE i.code = 'DRG0212' AND sb.quantity > 0 AND b.status = 'ACTIVE'
          AND b.expiry_date > CURRENT_DATE
    ) OR EXISTS (
        SELECT 1 FROM stock_balance sb JOIN item i ON i.id = sb.item_id
        WHERE i.code = 'DRG2055' AND sb.quantity > 0
    ) THEN
        RETURN;
    END IF;

    SELECT ple.* INTO replacement_price FROM price_list_entry ple
    JOIN price_list pl ON pl.id = ple.price_list_id
    WHERE ple.service_item_id = new_id AND pl.payer_category = 'CASH'
      AND ple.valid_to IS NULL
    ORDER BY ple.valid_from DESC LIMIT 1;
    IF replacement_price.id IS NULL THEN
        RAISE EXCEPTION 'Cannot restore DRG0212: DRG2055 has no current cash price';
    END IF;

    UPDATE price_list_entry SET valid_to = CURRENT_DATE
    WHERE id = replacement_price.id;
    INSERT INTO price_list_entry
        (price_list_id, service_item_id, amount_minor, currency_code, valid_from, created_by)
    VALUES (replacement_price.price_list_id, old_id, replacement_price.amount_minor,
            replacement_price.currency_code, CURRENT_DATE, replacement_price.created_by);

    UPDATE service_item SET archived_at = NULL, archived_by = NULL, is_active = TRUE
    WHERE id = old_id;
    UPDATE item SET active = TRUE WHERE code = 'DRG0212';
    UPDATE service_item SET is_active = FALSE, archived_at = now(),
        archived_by = replacement_price.created_by WHERE id = new_id;
    UPDATE item SET active = FALSE WHERE code = 'DRG2055';
END $$;
