-- Core consultation prices are required when triage routes a CASH encounter.
-- A prior catalogue edit could close a price or deactivate a consultation
-- service item. Restore only missing current prices; keep any active custom
-- rate unchanged, and reuse the most recent recorded rate where possible.
UPDATE service_item SET is_active = TRUE
WHERE code IN ('CONSULT_CLINICAL_OFFICER', 'CONSULT_GENERAL', 'CONSULT_SPECIALIST')
  AND is_active = FALSE;

WITH approved_rate (code, amount_minor) AS (
    VALUES ('CONSULT_CLINICAL_OFFICER', 5000::bigint),
           ('CONSULT_GENERAL', 8000::bigint),
           ('CONSULT_SPECIALIST', 30000::bigint)
)
INSERT INTO price_list_entry
    (price_list_id, service_item_id, amount_minor, currency_code, valid_from, created_by)
SELECT pl.id, si.id, COALESCE(previous.amount_minor, approved_rate.amount_minor),
       COALESCE(previous.currency_code, 'TZS'), CURRENT_DATE,
       COALESCE(previous.created_by, (SELECT id FROM app_user ORDER BY created_at LIMIT 1))
FROM approved_rate
JOIN service_item si ON si.code = approved_rate.code
JOIN price_list pl ON pl.payer_category = 'CASH'
LEFT JOIN LATERAL (
    SELECT ple.amount_minor, ple.currency_code, ple.created_by
    FROM price_list_entry ple
    WHERE ple.price_list_id = pl.id AND ple.service_item_id = si.id
    ORDER BY ple.created_at DESC, ple.id DESC LIMIT 1
) previous ON TRUE
WHERE NOT EXISTS (
    SELECT 1 FROM price_list_entry current_price
    WHERE current_price.price_list_id = pl.id
      AND current_price.service_item_id = si.id
      AND current_price.valid_to IS NULL
);
