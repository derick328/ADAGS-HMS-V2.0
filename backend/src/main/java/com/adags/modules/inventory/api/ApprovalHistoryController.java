package com.adags.modules.inventory.api;

import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuthorizationService;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/approval-history")
public class ApprovalHistoryController {
    private final NamedParameterJdbcTemplate jdbc;
    private final AuthorizationService authorization;

    public ApprovalHistoryController(NamedParameterJdbcTemplate jdbc, AuthorizationService authorization) {
        this.jdbc = jdbc;
        this.authorization = authorization;
    }

    public record HistoryEntry(UUID id, String category, String item, String decision,
                               Instant decidedAt, String note) {}

    @GetMapping
    public List<HistoryEntry> mine(@RequestParam(defaultValue = "50") int limit,
                                   @RequestParam(defaultValue = "0") int offset,
                                   @AuthenticationPrincipal Actor actor) {
        if (!authorization.hasAnyPermission(actor, "PHARMACY_ITEM_APPROVE", "INVOICE_CANCEL_APPROVE",
                "PAID_LINE_REFUND_REVIEW", "STOCK_WRITE_OFF_APPROVE", "PACKAGING_APPROVE", "PACKAGING_PROPOSE")) {
            throw new AccessDeniedException("Approval history permission required");
        }
        if (limit < 1 || limit > 100 || offset < 0) {
            throw new IllegalArgumentException("Limit must be 1 to 100 and offset must be non-negative");
        }
        return jdbc.query("""
                SELECT id, category, item, decision, decided_at, note FROM (
                    SELECT p.id, 'Pricing' AS category,
                           concat(CASE p.proposal_type WHEN 'NEW_ITEM' THEN 'New item: '
                               WHEN 'FORM_CHANGE' THEN 'Dosage form: ' ELSE 'Price change: ' END,
                               coalesce(p.proposed_name, i.name, p.item_id::text)) AS item,
                           p.status AS decision, p.reviewed_at AS decided_at, p.review_note AS note
                    FROM pharmacy_item_proposal p LEFT JOIN item i ON i.id = p.item_id
                    WHERE p.reviewed_by = :actorId AND p.reviewed_at IS NOT NULL
                    UNION ALL
                    SELECT c.id, 'Invoice cancellation', concat('Invoice ', c.invoice_id),
                           c.status, c.reviewed_at, c.review_note
                    FROM invoice_cancellation_request c
                    WHERE c.reviewed_by = :actorId AND c.reviewed_at IS NOT NULL
                    UNION ALL
                    SELECT r.id, 'Paid item refund', concat(s.name, ' · Invoice ', l.invoice_id),
                           r.status, r.reviewed_at, r.review_note
                    FROM paid_line_refund_request r
                    JOIN invoice_line l ON l.id = r.invoice_line_id
                    JOIN service_item s ON s.id = l.service_item_id
                    WHERE r.reviewed_by = :actorId AND r.reviewed_at IS NOT NULL
                    UNION ALL
                    SELECT a.id, 'Stock adjustment', concat(i.name, ' · Batch ', b.batch_number),
                           a.status, a.reviewed_at, a.review_reason
                    FROM stock_adjustment a
                    JOIN item i ON i.id = a.item_id
                    JOIN stock_batch b ON b.id = a.batch_id
                    WHERE a.reviewed_by = :actorId AND a.reviewed_at IS NOT NULL
                    UNION ALL
                    SELECT p.id, 'Packaging', concat(i.name, ' · ', p.packaging_unit),
                           CASE WHEN p.configured_directly THEN 'CONFIGURED' ELSE 'APPROVED' END,
                           p.approved_at, p.reason
                    FROM medicine_packaging p JOIN item i ON i.id = p.item_id
                    WHERE p.approved_by = :actorId AND p.approved_at IS NOT NULL
                      AND p.parent_proposal_id IS NULL
                    UNION ALL
                    SELECT p.id, 'Packaging', concat(i.name, ' · ', p.packaging_unit),
                           'REJECTED', p.rejected_at, p.rejection_reason
                    FROM medicine_packaging p JOIN item i ON i.id = p.item_id
                    WHERE p.rejected_by = :actorId AND p.rejected_at IS NOT NULL
                      AND p.parent_proposal_id IS NULL
                ) decisions
                ORDER BY decided_at DESC, id DESC
                LIMIT :limit OFFSET :offset
                """, new MapSqlParameterSource().addValue("actorId", actor.userId())
                .addValue("limit", limit).addValue("offset", offset),
                (rs, row) -> new HistoryEntry((UUID) rs.getObject("id"), rs.getString("category"),
                        rs.getString("item"), rs.getString("decision"),
                        rs.getTimestamp("decided_at").toInstant(), rs.getString("note")));
    }
}
