-- Older receipts recorded their line on the initial RECEIPT movement but left
-- stock_batch.receipt_line_id empty. Restore that unambiguous link so stock
-- reports use the purchase unit and pack factor saved at receipt time.
-- Stock balances and movement quantities are deliberately unchanged.
WITH unique_receipt_line AS (
    SELECT m.batch_id, min(m.reference_id::text)::uuid AS line_id
    FROM stock_movement m
    WHERE m.movement_type = 'RECEIPT'
      AND m.reference_type = 'STOCK_RECEIPT_LINE'
      AND m.reference_id IS NOT NULL
    GROUP BY m.batch_id
    HAVING count(DISTINCT m.reference_id) = 1
)
UPDATE stock_batch b
SET receipt_line_id = match.line_id
FROM unique_receipt_line match
JOIN stock_receipt_line l ON l.id = match.line_id
WHERE b.id = match.batch_id
  AND b.receipt_line_id IS NULL
  AND b.item_id = l.item_id
  AND b.batch_number = l.batch_number
  AND b.expiry_date = l.expiry_date;
