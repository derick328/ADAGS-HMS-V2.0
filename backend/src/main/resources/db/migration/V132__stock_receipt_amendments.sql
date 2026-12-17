ALTER TABLE stock_receipt ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;

CREATE TABLE stock_receipt_amendment (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    receipt_id UUID NOT NULL REFERENCES stock_receipt(id),
    line_id UUID NOT NULL REFERENCES stock_receipt_line(id),
    previous_receipt JSONB NOT NULL,
    previous_line JSONB NOT NULL,
    previous_batches JSONB NOT NULL,
    reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
    amended_by UUID NOT NULL REFERENCES app_user(id),
    amended_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_stock_receipt_amendment_receipt ON stock_receipt_amendment (receipt_id, amended_at DESC);
