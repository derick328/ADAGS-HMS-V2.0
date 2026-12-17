package com.adags.modules.inventory.application;

import com.adags.modules.inventory.domain.MovementType;
import com.adags.modules.inventory.domain.ItemRepository;
import com.adags.modules.inventory.domain.StockBalanceRepository;
import com.adags.modules.inventory.domain.StockBatchRepository;
import com.adags.modules.inventory.domain.StockMovement;
import com.adags.modules.inventory.domain.StockMovementRepository;
import com.adags.shared.authz.AuditRecorder;
import com.adags.shared.events.DomainEventPublisher;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.UUID;

@Service
public class StockAdjustmentService {
    private final NamedParameterJdbcTemplate jdbc;
    private final StockBatchRepository batches;
    private final ItemRepository items;
    private final StockBalanceRepository balances;
    private final StockMovementRepository movements;
    private final AuditRecorder audit;
    private final DomainEventPublisher events;

    public StockAdjustmentService(NamedParameterJdbcTemplate jdbc, StockBatchRepository batches,
                                  ItemRepository items,
                                  StockBalanceRepository balances, StockMovementRepository movements,
                                  AuditRecorder audit, DomainEventPublisher events) {
        this.jdbc = jdbc;
        this.batches = batches;
        this.items = items;
        this.balances = balances;
        this.movements = movements;
        this.audit = audit;
        this.events = events;
    }

    public record Adjustment(UUID id, UUID batchId, UUID itemId, UUID storeId, String type,
                             double quantityDelta, String reason, String status, UUID requestedBy,
                             Instant requestedAt, UUID reviewedBy, Instant reviewedAt, String reviewReason,
                             Double expectedQuantity, Double expectedStoreTotal) {
    }

    @Transactional
    public Adjustment request(UUID batchId, String type, double delta, String reason,
                              String idempotencyKey, UUID actorId) {
        return request(batchId, type, delta, reason, idempotencyKey, actorId, null, null);
    }

    @Transactional
    public Adjustment request(UUID batchId, String type, double delta, String reason,
                              String idempotencyKey, UUID actorId, Double expectedQuantity,
                              Double expectedStoreTotal) {
        return requestAtStore(batchId,null,type,delta,reason,idempotencyKey,actorId,expectedQuantity,expectedStoreTotal);
    }

    @Transactional
    public Adjustment requestAtStore(UUID batchId, UUID requestedStoreId, String type, double delta, String reason,
                                     String idempotencyKey, UUID actorId, Double expectedQuantity,
                                     Double expectedStoreTotal) {
        com.adags.shared.kernel.DecimalQuantity.require(delta);
        if (reason == null || reason.isBlank() || idempotencyKey == null || idempotencyKey.isBlank()) {
            throw new IllegalArgumentException("Reason and idempotency key are required");
        }
        if (type == null || !List.of("DAMAGED", "EXPIRED", "LOST", "PHYSICAL_COUNT",
                "RECEIPT_CORRECTION", "QUARANTINE", "DELETE_BATCH").contains(type)) {
            throw new IllegalArgumentException("Unsupported adjustment type");
        }
        if (type.equals("QUARANTINE") && delta != 0 || !type.equals("QUARANTINE") && delta == 0 ||
                List.of("DAMAGED", "EXPIRED", "LOST", "DELETE_BATCH").contains(type) && delta >= 0) {
            throw new IllegalArgumentException("Invalid quantity change for adjustment type");
        }
        if (type.equals("DELETE_BATCH") && (expectedQuantity == null || expectedStoreTotal == null
                || Double.compare(delta, -expectedQuantity) != 0)) {
            throw new IllegalArgumentException("Deleting stock requires a current batch and store count");
        }
        var batch = batches.findById(batchId).orElseThrow(() -> new NoSuchElementException("Batch not found"));
        UUID targetStoreId=requestedStoreId==null?batch.storeId():requestedStoreId;
        if (!targetStoreId.equals(batch.storeId())) {
            Long held=jdbc.queryForObject("""
                    SELECT count(*) FROM stock_balance bal JOIN store target ON target.id=bal.store_id
                    JOIN store origin ON origin.id=:origin
                    WHERE bal.batch_id=:batch AND bal.store_id=:store AND bal.quantity>0
                      AND target.facility_id=origin.facility_id
                    """,new MapSqlParameterSource().addValue("origin",batch.storeId())
                    .addValue("batch",batchId).addValue("store",targetStoreId),Long.class);
            if (held==null || held==0) throw new IllegalArgumentException("Batch is not held in the selected store");
            if (type.equals("QUARANTINE")) throw new IllegalArgumentException("Transferred batches require a store-specific correction, not global quarantine");
        }
        Adjustment prior = findByKeyIfPresent(idempotencyKey);
        if (prior != null) return sameRequest(prior, batchId, targetStoreId, type, delta, reason, expectedQuantity, expectedStoreTotal);
        if (expectedQuantity != null) {
            com.adags.shared.kernel.DecimalQuantity.require(expectedQuantity);
            if (!List.of("PHYSICAL_COUNT", "DELETE_BATCH").contains(type) || expectedQuantity < 0
                    || Double.compare(quantityAtStore(batchId,targetStoreId), expectedQuantity) != 0) {
                throw new IllegalArgumentException("Stock changed since the count was opened. Refresh and try again.");
            }
        }
        if (expectedStoreTotal != null) {
            com.adags.shared.kernel.DecimalQuantity.require(expectedStoreTotal);
            if (expectedQuantity == null || expectedStoreTotal < 0
                    || com.adags.shared.kernel.DecimalQuantity.add(expectedQuantity, delta) < 0
                    || com.adags.shared.kernel.DecimalQuantity.add(expectedStoreTotal, delta) < 0
                    || Double.compare(storeTotal(batch.itemId(), targetStoreId), expectedStoreTotal) != 0) {
                throw new IllegalArgumentException("Stock changed since the count was opened. Refresh and try again.");
            }
        }
        if (delta > 0) assertMayAddStock(batch.itemId());
        UUID id = UUID.randomUUID();
        List<UUID> inserted = jdbc.query("""
                INSERT INTO stock_adjustment
                  (id, batch_id, item_id, store_id, adjustment_type, quantity_delta,
                   reason, requested_by, idempotency_key, expected_quantity, expected_store_total)
                VALUES (:id, :batchId, :itemId, :storeId, :type, :delta,
                        :reason, :actorId, :key, :expectedQuantity, :expectedStoreTotal)
                ON CONFLICT (idempotency_key) DO NOTHING RETURNING id
                """, new MapSqlParameterSource().addValue("id", id).addValue("batchId", batchId)
                .addValue("itemId", batch.itemId()).addValue("storeId", targetStoreId)
                .addValue("type", type).addValue("delta", delta).addValue("reason", reason.trim())
                .addValue("actorId", actorId).addValue("key", idempotencyKey)
                .addValue("expectedQuantity", expectedQuantity)
                .addValue("expectedStoreTotal", expectedStoreTotal),
                (rs, row) -> (UUID) rs.getObject("id"));
        if (inserted.isEmpty()) {
            return sameRequest(findByKey(idempotencyKey), batchId, targetStoreId, type, delta, reason,
                    expectedQuantity, expectedStoreTotal);
        }
        audit.record(actorId, "STOCK_ADJUSTMENT_REQUEST", "STOCK_ADJUSTMENT", id, null);
        events.publish("StockAdjustmentRequested", java.util.Map.of("adjustmentId", id.toString()));
        return findById(id);
    }

    @Transactional
    public Adjustment review(UUID id, boolean approve, String reviewReason, UUID actorId) {
        Adjustment adjustment = jdbc.query("""
                SELECT id, batch_id, item_id, store_id, adjustment_type, quantity_delta,
                       reason, status, requested_by, requested_at, reviewed_by, reviewed_at, review_reason, expected_quantity, expected_store_total
                FROM stock_adjustment WHERE id = :id FOR UPDATE
                """, new MapSqlParameterSource("id", id), this::map).stream().findFirst()
                .orElseThrow(() -> new NoSuchElementException("Adjustment not found"));
        if (!adjustment.status().equals("PENDING")) {
            throw new IllegalStateException("Adjustment has already been reviewed");
        }
        if (actorId.equals(adjustment.requestedBy())) {
            throw new IllegalArgumentException("A second person must approve a stock adjustment");
        }
        if (!approve && (reviewReason == null || reviewReason.isBlank())) {
            throw new IllegalArgumentException("Rejection reason is required");
        }
        if (approve) {
            if (adjustment.expectedQuantity() != null) {
                record LockedBalance(UUID batchId, double quantity) {}
                List<LockedBalance> locked = jdbc.query("""
                        SELECT batch_id, quantity FROM stock_balance
                        WHERE item_id = :itemId AND store_id = :storeId
                        ORDER BY batch_id FOR UPDATE
                        """, new MapSqlParameterSource().addValue("itemId", adjustment.itemId())
                        .addValue("storeId", adjustment.storeId()),
                        (rs, row) -> new LockedBalance((UUID) rs.getObject("batch_id"), rs.getDouble("quantity")));
                Double batchQuantity = locked.stream().filter(row -> row.batchId().equals(adjustment.batchId()))
                        .map(LockedBalance::quantity).findFirst().orElse(null);
                if (batchQuantity == null || Double.compare(batchQuantity, adjustment.expectedQuantity()) != 0) {
                    throw new IllegalArgumentException("Stock changed after this count was requested. Reject it and ask for a new count.");
                }
                if (adjustment.expectedStoreTotal() != null) {
                    double lockedTotal = locked.stream().map(LockedBalance::quantity)
                            .reduce(0d, com.adags.shared.kernel.DecimalQuantity::add);
                    if (Double.compare(lockedTotal,
                            adjustment.expectedStoreTotal()) != 0) {
                        throw new IllegalArgumentException("Stock changed after this count was requested. Reject it and ask for a new count.");
                    }
                }
            }
            if (adjustment.quantityDelta() > 0) assertMayAddStock(adjustment.itemId());
            if (adjustment.type().equals("QUARANTINE")) {
                jdbc.update("UPDATE stock_batch SET status = 'QUARANTINED' WHERE id = :id",
                        new MapSqlParameterSource("id", adjustment.batchId()));
            } else {
                balances.applyDelta(adjustment.itemId(), adjustment.batchId(),
                        adjustment.storeId(), adjustment.quantityDelta());
                MovementType movementType = adjustment.quantityDelta() < 0
                        && List.of("DAMAGED", "EXPIRED", "LOST", "DELETE_BATCH").contains(adjustment.type())
                        ? MovementType.WRITE_OFF : MovementType.ADJUSTMENT;
                movements.insert(StockMovement.record(adjustment.itemId(), adjustment.batchId(),
                        adjustment.storeId(), adjustment.quantityDelta(), movementType,
                        "STOCK_ADJUSTMENT", id, actorId));
                Double remaining = jdbc.queryForObject("""
                        SELECT COALESCE(SUM(quantity), 0) FROM stock_balance WHERE batch_id = :id
                        """, new MapSqlParameterSource("id", adjustment.batchId()), Double.class);
                if (adjustment.quantityDelta() < 0 && remaining != null && remaining == 0) {
                    jdbc.update("UPDATE stock_batch SET status = 'WRITTEN_OFF' WHERE id = :id",
                            new MapSqlParameterSource("id", adjustment.batchId()));
                }
            }
        }
        jdbc.update("""
                UPDATE stock_adjustment SET status = :status, reviewed_by = :actorId,
                  reviewed_at = now(), review_reason = :reason WHERE id = :id
                """, new MapSqlParameterSource().addValue("id", id)
                .addValue("status", approve ? "APPROVED" : "REJECTED")
                .addValue("actorId", actorId).addValue("reason", reviewReason));
        audit.record(actorId, approve ? "STOCK_ADJUSTMENT_APPROVE" : "STOCK_ADJUSTMENT_REJECT",
                "STOCK_ADJUSTMENT", id, null);
        events.publish(approve ? "StockAdjustmentApproved" : "StockAdjustmentRejected",
                java.util.Map.of("adjustmentId", id.toString()));
        return findById(id);
    }

    public Adjustment findById(UUID id) {
        return jdbc.query("""
                SELECT id, batch_id, item_id, store_id, adjustment_type, quantity_delta,
                       reason, status, requested_by, requested_at, reviewed_by, reviewed_at, review_reason, expected_quantity, expected_store_total
                FROM stock_adjustment WHERE id = :id
                """, new MapSqlParameterSource("id", id), this::map).stream().findFirst()
                .orElseThrow(() -> new NoSuchElementException("Adjustment not found"));
    }

    public List<Adjustment> forStore(UUID storeId) {
        return jdbc.query("""
                SELECT id, batch_id, item_id, store_id, adjustment_type, quantity_delta,
                       reason, status, requested_by, requested_at, reviewed_by, reviewed_at, review_reason, expected_quantity, expected_store_total
                FROM stock_adjustment WHERE store_id = :storeId ORDER BY requested_at DESC LIMIT 100
                """, new MapSqlParameterSource("storeId", storeId), this::map);
    }

    public List<Adjustment> pending(List<UUID> storeIds) {
        return jdbc.query("""
                SELECT id, batch_id, item_id, store_id, adjustment_type, quantity_delta,
                       reason, status, requested_by, requested_at, reviewed_by, reviewed_at, review_reason, expected_quantity, expected_store_total
                FROM stock_adjustment WHERE status = 'PENDING' AND store_id IN (:storeIds)
                ORDER BY requested_at LIMIT 100
                """, new MapSqlParameterSource("storeIds", storeIds), this::map);
    }

    private Adjustment findByKey(String key) {
        UUID id = jdbc.queryForObject("SELECT id FROM stock_adjustment WHERE idempotency_key = :key",
                new MapSqlParameterSource("key", key), UUID.class);
        return findById(id);
    }

    private Adjustment findByKeyIfPresent(String key) {
        List<UUID> ids = jdbc.query("SELECT id FROM stock_adjustment WHERE idempotency_key = :key",
                new MapSqlParameterSource("key", key), (rs, row) -> (UUID) rs.getObject("id"));
        return ids.isEmpty() ? null : findById(ids.getFirst());
    }

    private Adjustment sameRequest(Adjustment existing, UUID batchId, UUID storeId, String type, double delta,
                                   String reason, Double expectedQuantity, Double expectedStoreTotal) {
        if (!existing.batchId().equals(batchId) || !existing.storeId().equals(storeId) || !existing.type().equals(type)
                || existing.quantityDelta() != delta || !existing.reason().equals(reason.trim())
                || !java.util.Objects.equals(existing.expectedQuantity(), expectedQuantity)
                || !java.util.Objects.equals(existing.expectedStoreTotal(), expectedStoreTotal)) {
            throw new IllegalStateException("Idempotency key belongs to another adjustment");
        }
        return existing;
    }

    private double storeTotal(UUID itemId, UUID storeId) {
        Double total = jdbc.queryForObject("""
                SELECT COALESCE(SUM(quantity), 0) FROM stock_balance
                WHERE item_id = :itemId AND store_id = :storeId
                """, new MapSqlParameterSource().addValue("itemId", itemId)
                .addValue("storeId", storeId), Double.class);
        return total == null ? 0 : total;
    }

    private double quantityAtStore(UUID batchId,UUID storeId) {
        List<Double> values=jdbc.query("SELECT quantity FROM stock_balance WHERE batch_id=:batch AND store_id=:store",
                new MapSqlParameterSource().addValue("batch",batchId).addValue("store",storeId),
                (rs,row) -> rs.getDouble("quantity"));
        return values.isEmpty()?0:values.getFirst();
    }

    private void assertMayAddStock(UUID itemId) {
        var item = items.findById(itemId).orElseThrow(() -> new NoSuchElementException("Item not found"));
        item.assertDispensable();
        if (!item.active()) throw new IllegalArgumentException("Inactive medicine cannot gain usable stock");
    }

    private Adjustment map(ResultSet rs, int row) throws SQLException {
        return new Adjustment((UUID) rs.getObject("id"), (UUID) rs.getObject("batch_id"),
                (UUID) rs.getObject("item_id"), (UUID) rs.getObject("store_id"),
                rs.getString("adjustment_type"), rs.getDouble("quantity_delta"), rs.getString("reason"),
                rs.getString("status"), (UUID) rs.getObject("requested_by"),
                rs.getTimestamp("requested_at").toInstant(), (UUID) rs.getObject("reviewed_by"),
                rs.getTimestamp("reviewed_at") == null ? null : rs.getTimestamp("reviewed_at").toInstant(),
                rs.getString("review_reason"), nullableQuantity(rs, "expected_quantity"),
                nullableQuantity(rs, "expected_store_total"));
    }

    private static Double nullableQuantity(ResultSet rs, String column) throws SQLException {
        BigDecimal value = rs.getBigDecimal(column);
        return value == null ? null : value.doubleValue();
    }
}
