package com.adags.modules.inventory.application;

import com.adags.modules.inventory.domain.SupplierRepository;
import com.adags.shared.authz.AuditRecorder;
import com.adags.shared.events.DomainEventPublisher;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.UUID;

@Service
public class AmendStockReceiptService {
    public record Details(UUID supplierId, String invoiceNumber, String deliveryNoteNumber,
                          LocalDate invoiceDate, LocalDate deliveryDate, String receiptNotes,
                          String batchNumber, LocalDate expiryDate, String discrepancyReason,
                          String lineNotes, Integer orderedQuantity, Long unitPurchaseCostMinor,
                          int expectedRevision,
                          String amendmentReason) {}

    private final NamedParameterJdbcTemplate jdbc;
    private final SupplierRepository suppliers;
    private final AuditRecorder audit;
    private final DomainEventPublisher events;

    public AmendStockReceiptService(NamedParameterJdbcTemplate jdbc, SupplierRepository suppliers,
                                    AuditRecorder audit, DomainEventPublisher events) {
        this.jdbc = jdbc;
        this.suppliers = suppliers;
        this.audit = audit;
        this.events = events;
    }

    @Transactional
    public UUID receiptIdForBatch(UUID batchId) {
        return jdbc.query("SELECT l.receipt_id FROM stock_batch b JOIN stock_receipt_line l "
                        + "ON l.id = b.receipt_line_id WHERE b.id = :id",
                new MapSqlParameterSource("id", batchId), (rs, row) -> (UUID) rs.getObject(1))
                .stream().findFirst().orElseThrow(() -> new NoSuchElementException("This batch has no receiving record"));
    }

    public UUID lineIdForBatch(UUID batchId) {
        return jdbc.query("SELECT receipt_line_id FROM stock_batch WHERE id = :id AND receipt_line_id IS NOT NULL",
                new MapSqlParameterSource("id", batchId), (rs, row) -> (UUID) rs.getObject(1))
                .stream().findFirst().orElseThrow(() -> new NoSuchElementException("This batch has no receiving line"));
    }

    @Transactional
    public void amend(UUID receiptId, UUID lineId, Details details, UUID actorId) {
        if (details == null || details.supplierId() == null || blank(details.invoiceNumber())
                || blank(details.deliveryNoteNumber()) || blank(details.batchNumber())
                || blank(details.amendmentReason())
                || details.invoiceDate() == null || details.deliveryDate() == null || details.expiryDate() == null) {
            throw new IllegalArgumentException("Supplier, document numbers, dates and batch number are required");
        }
        var supplier = suppliers.findById(details.supplierId())
                .orElseThrow(() -> new NoSuchElementException("Supplier not found"));
        if (!supplier.active()) throw new IllegalArgumentException("Choose an active supplier");
        LocalDate today = LocalDate.now(ZoneId.of("Africa/Dar_es_Salaam"));
        if (details.invoiceDate().isAfter(today) || details.deliveryDate().isAfter(today)) {
            throw new IllegalArgumentException("Invoice and delivery dates cannot be in the future");
        }
        if (details.orderedQuantity() != null && details.orderedQuantity() <= 0
                || details.unitPurchaseCostMinor() != null && details.unitPurchaseCostMinor() < 0) {
            throw new IllegalArgumentException("Ordered quantity and purchase cost must be nonnegative");
        }
        var params = new MapSqlParameterSource().addValue("receipt", receiptId).addValue("line", lineId)
                .addValue("supplier", details.supplierId()).addValue("invoice", details.invoiceNumber().trim())
                .addValue("deliveryNote", details.deliveryNoteNumber().trim())
                .addValue("invoiceDate", details.invoiceDate()).addValue("deliveryDate", details.deliveryDate())
                .addValue("receiptNotes", details.receiptNotes())
                .addValue("batch", details.batchNumber().trim()).addValue("expiry", details.expiryDate())
                .addValue("reason", details.discrepancyReason()).addValue("lineNotes", details.lineNotes());
        var received = jdbc.query("SELECT confirmed_at, revision FROM stock_receipt WHERE id = :receipt FOR UPDATE", params,
                (rs, row) -> new ReceiptVersion(rs.getTimestamp(1).toInstant(), rs.getInt(2)));
        if (received.isEmpty()) throw new NoSuchElementException("Receipt not found");
        if (received.getFirst().revision() != details.expectedRevision()) {
            throw new IllegalStateException("Receipt changed since it was opened. Refresh and try again.");
        }
        // The original batch creation constraint also applies to amendments.
        LocalDate receivedDate = received.getFirst().confirmedAt().atZone(ZoneId.of("Africa/Dar_es_Salaam")).toLocalDate();
        if (!details.expiryDate().isAfter(receivedDate)) {
            throw new IllegalArgumentException("Expiry date must be after the receipt date");
        }
        int snapshotCount = jdbc.update("""
                INSERT INTO stock_receipt_amendment
                  (receipt_id, line_id, previous_receipt, previous_line, previous_batches, reason, amended_by)
                SELECT :receipt, :line, to_jsonb(r), to_jsonb(l),
                       (SELECT COALESCE(jsonb_agg(to_jsonb(b)), '[]'::jsonb)
                          FROM stock_batch b JOIN stock_receipt_line snapshot_line
                            ON snapshot_line.id = b.receipt_line_id
                         WHERE snapshot_line.receipt_id = :receipt),
                       :amendmentReason, :actor
                FROM stock_receipt r JOIN stock_receipt_line l ON l.receipt_id = r.id
                WHERE r.id = :receipt AND l.id = :line
                """, params.addValue("amendmentReason", details.amendmentReason().trim())
                        .addValue("actor", actorId));
        if (snapshotCount == 0) throw new NoSuchElementException("Receipt line not found");
        var quantities = jdbc.query("SELECT received_quantity, accepted_quantity, rejected_quantity, unit_purchase_cost_minor, "
                + "quantity_in_base_units FROM stock_receipt_line WHERE id = :line", params,
                (rs, row) -> new Quantity(rs.getDouble(1), rs.getDouble(2), rs.getDouble(3),
                        rs.getObject(4, Long.class), rs.getDouble(5)));
        Quantity quantity = quantities.getFirst();
        if (blank(details.discrepancyReason()) && (quantity.rejected() > 0
                || details.orderedQuantity() != null &&
                   Double.compare(details.orderedQuantity(), quantity.received()) != 0)) {
            throw new IllegalArgumentException("Enter a discrepancy reason for rejected or missing stock");
        }
        Long cost = details.unitPurchaseCostMinor();
        Long receivedCost;
        Long acceptedCost;
        try {
            receivedCost = cost == null ? null : java.math.BigDecimal.valueOf(cost)
                    .multiply(java.math.BigDecimal.valueOf(quantity.received())).longValueExact();
            acceptedCost = cost == null ? null : java.math.BigDecimal.valueOf(cost)
                    .multiply(java.math.BigDecimal.valueOf(quantity.accepted())).longValueExact();
        } catch (ArithmeticException ex) {
            throw new IllegalArgumentException("Purchase cost exceeds the supported range", ex);
        }
        if (!java.util.Objects.equals(cost, quantity.cost())) {
            var batches = jdbc.query("SELECT id, sealed_package_cost_minor FROM stock_batch "
                    + "WHERE receipt_line_id = :line FOR UPDATE", params,
                    (rs, row) -> new Batch((UUID) rs.getObject(1), rs.getObject(2, Long.class)));
            if (batches.size() != 1 || quantity.factor() < 1 || quantity.factor() != Math.rint(quantity.factor())
                    || cost != null && cost % (long) quantity.factor() != 0) {
                throw new IllegalArgumentException("This purchase cost cannot be changed because the receipt has multiple cost tranches or needs a split cost tranche");
            }
            jdbc.query("SELECT quantity FROM stock_balance WHERE batch_id = :batchId FOR UPDATE",
                    new MapSqlParameterSource("batchId", batches.getFirst().id()),
                    (rs, row) -> rs.getDouble(1));
            Long otherMovements = jdbc.queryForObject("SELECT count(*) FROM stock_movement "
                    + "WHERE batch_id = :batchId AND movement_type <> 'RECEIPT'",
                    new MapSqlParameterSource("batchId", batches.getFirst().id()), Long.class);
            if (otherMovements != null && otherMovements > 0) {
                throw new IllegalArgumentException("Purchase cost cannot change after stock has moved");
            }
            jdbc.update("UPDATE stock_batch SET unit_cost_amount_minor = :baseCost, "
                    + "sealed_package_cost_minor = :sealedCost, cost_known = :known WHERE id = :batchId",
                    new MapSqlParameterSource().addValue("batchId", batches.getFirst().id())
                            .addValue("baseCost", cost == null ? 0 : cost / (long) quantity.factor())
                            .addValue("sealedCost", batches.getFirst().sealedCost() == null ? null : cost)
                            .addValue("known", cost != null));
        }
        jdbc.update("UPDATE stock_receipt_line SET batch_number = :batch, expiry_date = :expiry, "
                + "discrepancy_reason = :reason, notes = :lineNotes, ordered_quantity = :ordered, "
                + "missing_quantity = CASE WHEN :ordered IS NULL THEN 0 ELSE greatest(:ordered - received_quantity, 0) END, "
                + "unit_purchase_cost_minor = :cost, received_cost_minor = :receivedCost, "
                + "accepted_cost_minor = :acceptedCost "
                + "WHERE id = :line AND receipt_id = :receipt", params.addValue("ordered", details.orderedQuantity())
                        .addValue("cost", cost).addValue("receivedCost", receivedCost)
                        .addValue("acceptedCost", acceptedCost));
        jdbc.update("UPDATE stock_receipt SET supplier_id = :supplier, invoice_number = :invoice, "
                + "delivery_note_number = :deliveryNote, invoice_date = :invoiceDate, "
                + "delivery_date = :deliveryDate, notes = :receiptNotes, revision = revision + 1 "
                + "WHERE id = :receipt", params);
        jdbc.update("""
                UPDATE stock_receipt SET
                  total_received_cost_minor = (SELECT CASE WHEN bool_or(unit_purchase_cost_minor IS NULL) THEN NULL
                      ELSE sum(received_cost_minor) END FROM stock_receipt_line WHERE receipt_id = :receipt),
                  total_accepted_cost_minor = (SELECT CASE WHEN bool_or(unit_purchase_cost_minor IS NULL) THEN NULL
                      ELSE sum(accepted_cost_minor) END FROM stock_receipt_line WHERE receipt_id = :receipt)
                WHERE id = :receipt
                """, params);
        jdbc.update("UPDATE stock_batch SET supplier_id = :supplier, delivery_note_ref = :deliveryNote "
                + "WHERE receipt_line_id IN (SELECT id FROM stock_receipt_line WHERE receipt_id = :receipt)", params);
        jdbc.update("UPDATE stock_batch SET batch_number = :batch, expiry_date = :expiry, notes = :lineNotes "
                + "WHERE receipt_line_id = :line", params);
        audit.record(actorId, "STOCK_RECEIPT_AMEND", "STOCK_RECEIPT", receiptId, null);
        events.publish("StockReceiptAmended", Map.of("receiptId", receiptId.toString(), "lineId", lineId.toString()));
    }

    private static boolean blank(String value) { return value == null || value.isBlank(); }
    private record Quantity(double received, double accepted, double rejected, Long cost, double factor) {}
    private record Batch(UUID id, Long sealedCost) {}
    private record ReceiptVersion(java.time.Instant confirmedAt, int revision) {}
}
