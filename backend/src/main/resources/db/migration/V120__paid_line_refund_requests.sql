-- Reception can request a refund for one paid invoice line. Money moves only
-- after an independent admin review. Issued lines and payments stay intact.
CREATE TABLE paid_line_refund_request (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_line_id UUID NOT NULL REFERENCES invoice_line(id),
    amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
    currency_code TEXT NOT NULL,
    reason TEXT NOT NULL CHECK (length(btrim(reason)) >= 20),
    requested_by UUID NOT NULL REFERENCES app_user(id),
    requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
    reviewed_by UUID REFERENCES app_user(id),
    reviewed_at TIMESTAMPTZ,
    review_note TEXT,
    CHECK ((status = 'PENDING' AND reviewed_by IS NULL AND reviewed_at IS NULL)
        OR (status IN ('APPROVED', 'REJECTED') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)),
    CHECK (status <> 'REJECTED' OR length(btrim(coalesce(review_note, ''))) >= 10),
    CHECK (reviewed_by IS NULL OR reviewed_by <> requested_by)
);
CREATE UNIQUE INDEX paid_line_refund_one_pending ON paid_line_refund_request(invoice_line_id) WHERE status = 'PENDING';
CREATE INDEX paid_line_refund_pending_time ON paid_line_refund_request(status, requested_at);

INSERT INTO permission (code, module, description, is_clinical) VALUES
  ('PAID_LINE_REFUND_REQUEST', 'billing', 'Request a refund of a paid invoice item', FALSE),
  ('PAID_LINE_REFUND_REVIEW', 'billing', 'Approve or reject a paid item refund', FALSE)
ON CONFLICT DO NOTHING;
INSERT INTO role_permission (role_id, permission_id)
SELECT r.id, p.id FROM role r, permission p
WHERE (r.code = 'RECEPTIONIST' AND p.code = 'PAID_LINE_REFUND_REQUEST')
   OR (r.code = 'ADMIN' AND p.code = 'PAID_LINE_REFUND_REVIEW')
ON CONFLICT DO NOTHING;
