-- Historical corrections are explicit, attributable, and append-only.
CREATE TABLE financial_expense_correction (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    expense_id UUID NOT NULL REFERENCES expense(id),
    previous_facility_id UUID REFERENCES facility(id),
    corrected_facility_id UUID REFERENCES facility(id),
    previous_department TEXT,
    corrected_department TEXT NOT NULL,
    reason TEXT NOT NULL CHECK (length(btrim(reason)) >= 5),
    corrected_by UUID NOT NULL REFERENCES app_user(id),
    corrected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (corrected_facility_id IS NOT NULL)
);
CREATE INDEX idx_financial_expense_correction_expense
    ON financial_expense_correction(expense_id, corrected_at DESC);
CREATE TRIGGER financial_expense_correction_immutable BEFORE UPDATE OR DELETE
    ON financial_expense_correction FOR EACH ROW
    EXECUTE FUNCTION prevent_financial_correction_history_mutation();

-- A review records an administrator's decision about a possible duplicate;
-- it does not alter or erase either financial transaction.
CREATE TABLE financial_discrepancy_review (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    facility_id UUID NOT NULL REFERENCES facility(id),
    expense_id UUID NOT NULL REFERENCES expense(id),
    receipt_id UUID NOT NULL REFERENCES stock_receipt(id),
    decision TEXT NOT NULL CHECK (decision IN ('FALSE_POSITIVE','CONFIRMED_DUPLICATE')),
    reason TEXT NOT NULL CHECK (length(btrim(reason)) >= 5),
    reviewed_by UUID NOT NULL REFERENCES app_user(id),
    reviewed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (expense_id, receipt_id)
);
CREATE TRIGGER financial_discrepancy_review_immutable BEFORE UPDATE OR DELETE
    ON financial_discrepancy_review FOR EACH ROW
    EXECUTE FUNCTION prevent_financial_correction_history_mutation();
