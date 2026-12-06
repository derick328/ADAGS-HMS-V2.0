package com.adags.modules.billing.application;

import com.adags.modules.billing.domain.InvoiceLine;
import com.adags.modules.billing.domain.InvoiceLineRepository;
import com.adags.modules.billing.domain.InvoiceRepository;
import com.adags.modules.billing.domain.CreditNote;
import com.adags.modules.billing.domain.CreditNoteRepository;
import com.adags.modules.billing.domain.CreditNoteStatus;
import com.adags.modules.billing.domain.PaymentAllocation;
import com.adags.modules.billing.domain.PaymentAllocationRepository;
import com.adags.modules.billing.domain.Refund;
import com.adags.modules.billing.domain.RefundRepository;
import com.adags.modules.billing.domain.RefundStatus;
import com.adags.shared.kernel.Money;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.UUID;

@Service
public class PaidLineRefundService {
    public record PaidLineRefundRequestView(UUID id, UUID invoiceLineId, UUID invoiceId, String itemName, long amountMinor,
                          String currencyCode, String reason, UUID requestedBy, Instant requestedAt,
                          String status, UUID reviewedBy, Instant reviewedAt, String reviewNote) {}

    private final NamedParameterJdbcTemplate jdbc;
    private final InvoiceLineRepository lines;
    private final PaymentAllocationRepository allocations;
    private final RefundRepository refunds;
    private final ReviewRefundService reviewRefund;
    private final CreditNoteRepository creditNotes;
    private final InvoiceRepository invoices;

    public PaidLineRefundService(NamedParameterJdbcTemplate jdbc, InvoiceLineRepository lines,
                                 PaymentAllocationRepository allocations, RefundRepository refunds,
                                 ReviewRefundService reviewRefund, CreditNoteRepository creditNotes,
                                 InvoiceRepository invoices) {
        this.jdbc = jdbc;
        this.lines = lines;
        this.allocations = allocations;
        this.refunds = refunds;
        this.reviewRefund = reviewRefund;
        this.creditNotes = creditNotes;
        this.invoices = invoices;
    }

    @Transactional
    public PaidLineRefundRequestView request(UUID lineId, String reason, UUID actorId) {
        if (reason == null || reason.trim().length() < 20) {
            throw new IllegalArgumentException("Explain the refund in at least 20 characters.");
        }
        InvoiceLine line = lines.findById(lineId).orElseThrow(() -> new NoSuchElementException("Invoice item not found"));
        Integer otherPending = jdbc.queryForObject("""
                SELECT COUNT(*) FROM refund r JOIN payment_allocation a ON a.id = r.payment_allocation_id
                WHERE a.invoice_line_id = :lineId AND r.status = 'PENDING'
                """, new MapSqlParameterSource("lineId", lineId), Integer.class);
        if (otherPending != null && otherPending > 0) {
            throw new IllegalArgumentException("A refund for this paid item is already awaiting review.");
        }
        List<PaymentAllocation> paid = allocations.findSettledByInvoiceLineId(lineId);
        long refundable = paid.stream().mapToLong(a -> a.amount().amountMinor() - a.refundedMinor()).sum();
        if (refundable <= 0) throw new IllegalArgumentException("This item has no settled payment left to refund.");
        UUID id = jdbc.queryForObject("""
                INSERT INTO paid_line_refund_request(invoice_line_id, amount_minor, currency_code, reason, requested_by)
                VALUES (:lineId, :amount, :currency, :reason, :actor) RETURNING id
                """, new MapSqlParameterSource().addValue("lineId", lineId).addValue("amount", refundable)
                .addValue("currency", line.patientPortion().currencyCode())
                .addValue("reason", reason.trim()).addValue("actor", actorId), UUID.class);
        return find(id);
    }

    public List<PaidLineRefundRequestView> pending() {
        return jdbc.query(SELECT + " WHERE r.status = 'PENDING' ORDER BY r.requested_at", new MapSqlParameterSource(),
                (rs, n) -> map(rs));
    }

    public PaidLineRefundRequestView find(UUID id) {
        return jdbc.query(SELECT + " WHERE r.id = :id", new MapSqlParameterSource("id", id),
                (rs, n) -> map(rs)).stream().findFirst()
                .orElseThrow(() -> new NoSuchElementException("Refund request not found"));
    }

    @Transactional
    public PaidLineRefundRequestView review(UUID id, boolean approve, String note, UUID actorId) {
        List<UUID> locked = jdbc.query("SELECT id FROM paid_line_refund_request WHERE id = :id AND status = 'PENDING' FOR UPDATE",
                new MapSqlParameterSource("id", id), (rs, n) -> (UUID) rs.getObject(1));
        if (locked.isEmpty()) throw new IllegalArgumentException("Refund request has already been reviewed.");
        PaidLineRefundRequestView request = find(id);
        if (request.requestedBy().equals(actorId)) throw new IllegalArgumentException("You cannot review your own refund request.");
        if (!approve && (note == null || note.trim().length() < 10)) {
            throw new IllegalArgumentException("Explain the rejection in at least 10 characters.");
        }
        if (approve) {
            long remaining = request.amountMinor();
            for (PaymentAllocation allocation : allocations.findSettledByInvoiceLineId(request.invoiceLineId())) {
                long available = allocation.amount().amountMinor() - allocation.refundedMinor();
                long amount = Math.min(remaining, available);
                if (amount <= 0) continue;
                Refund refund = refunds.insert(Refund.request(allocation.id(),
                        new Money(amount, request.currencyCode()), request.reason(), request.requestedBy(), true));
                reviewRefund.review(new ReviewRefundCommand(refund.id(), RefundStatus.APPLIED, actorId,
                        "Approved paid item refund request " + id + (note == null || note.isBlank() ? "" : ": " + note.trim())));
                remaining -= amount;
                if (remaining == 0) break;
            }
            if (remaining != 0) throw new IllegalArgumentException("Payment on this item changed. Review a new request.");
            // A refund restores the invoice balance. Offset the refunded item
            // with a credit note so it cannot be collected a second time.
            Money amount = new Money(request.amountMinor(), request.currencyCode());
            CreditNote creditNote = creditNotes.insert(CreditNote.issue(request.invoiceId(), amount,
                    "Paid item refund: " + request.reason(), "invoice-line:" + request.invoiceLineId(),
                    request.requestedBy(), true));
            invoices.recordCreditNote(request.invoiceId(), amount);
            creditNotes.decide(creditNote.id(), CreditNoteStatus.APPLIED, actorId,
                    "Approved paid item refund request " + id);
        }
        jdbc.update("""
                UPDATE paid_line_refund_request SET status = :status, reviewed_by = :actor,
                    reviewed_at = now(), review_note = :note WHERE id = :id
                """, new MapSqlParameterSource().addValue("id", id).addValue("status", approve ? "APPROVED" : "REJECTED")
                .addValue("actor", actorId).addValue("note", note == null ? null : note.trim()));
        return find(id);
    }

    private static final String SELECT = """
            SELECT r.*, l.invoice_id, s.name AS item_name
            FROM paid_line_refund_request r
            JOIN invoice_line l ON l.id = r.invoice_line_id
            JOIN service_item s ON s.id = l.service_item_id
            """;

    private static PaidLineRefundRequestView map(java.sql.ResultSet rs) throws java.sql.SQLException {
        var reviewedAt = rs.getTimestamp("reviewed_at");
        return new PaidLineRefundRequestView((UUID) rs.getObject("id"), (UUID) rs.getObject("invoice_line_id"),
                (UUID) rs.getObject("invoice_id"), rs.getString("item_name"), rs.getLong("amount_minor"),
                rs.getString("currency_code"), rs.getString("reason"), (UUID) rs.getObject("requested_by"),
                rs.getTimestamp("requested_at").toInstant(), rs.getString("status"),
                (UUID) rs.getObject("reviewed_by"), reviewedAt == null ? null : reviewedAt.toInstant(),
                rs.getString("review_note"));
    }
}
