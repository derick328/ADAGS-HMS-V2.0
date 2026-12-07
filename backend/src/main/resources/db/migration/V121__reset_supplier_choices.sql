-- Remove the five example suppliers from the pharmacist's picker. Historical
-- batches and receipts must keep their supplier references, so those rows
-- stay inactive; example rows without references can be deleted entirely.
UPDATE supplier
SET active = FALSE
WHERE code IN ('MSD', 'SHELYS', 'MEDIVET', 'KARIBUPHARM', 'SURGIPHARM');

DELETE FROM supplier s
WHERE s.code IN ('MSD', 'SHELYS', 'MEDIVET', 'KARIBUPHARM', 'SURGIPHARM')
  AND NOT EXISTS (SELECT 1 FROM stock_batch b WHERE b.supplier_id = s.id)
  AND NOT EXISTS (SELECT 1 FROM stock_receipt r WHERE r.supplier_id = s.id);
