ALTER TABLE stock_adjustment
    DROP CONSTRAINT stock_adjustment_adjustment_type_check;

ALTER TABLE stock_adjustment
    ADD CONSTRAINT stock_adjustment_adjustment_type_check
    CHECK (adjustment_type IN
      ('DAMAGED', 'EXPIRED', 'LOST', 'PHYSICAL_COUNT',
       'RECEIPT_CORRECTION', 'QUARANTINE', 'DELETE_BATCH'));

ALTER TABLE stock_adjustment
    ADD CONSTRAINT stock_adjustment_delete_batch_count_check
    CHECK (adjustment_type <> 'DELETE_BATCH' OR
           (quantity_delta < 0 AND expected_quantity IS NOT NULL
            AND expected_store_total IS NOT NULL
            AND quantity_delta = -expected_quantity));
