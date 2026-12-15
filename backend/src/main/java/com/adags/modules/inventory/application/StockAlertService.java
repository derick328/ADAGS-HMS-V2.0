package com.adags.modules.inventory.application;

import com.adags.shared.authz.AuditRecorder;
import com.adags.shared.settings.ProtocolSettingReader;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.UUID;

@Service
public class StockAlertService {
    private static final String EXPIRY_WINDOW_KEY = "pharmacy.stock.expiry_watchlist_window_days";
    private final NamedParameterJdbcTemplate jdbc;
    private final ProtocolSettingReader settings;
    private final AuditRecorder audit;

    public StockAlertService(NamedParameterJdbcTemplate jdbc, ProtocolSettingReader settings, AuditRecorder audit) {
        this.jdbc = jdbc;
        this.settings = settings;
        this.audit = audit;
    }

    public record LowStockAlert(UUID itemId, String itemCode, String itemName, String baseUnit, UUID storeId, String storeName,
                                double availableQuantity, Double referenceQuantity, Double minimumQuantity,
                                double effectiveMinimum, boolean thirtyPercentLow, boolean belowMinimum) {}

    public record ExpiringAlert(UUID batchId, UUID itemId, String itemCode, String itemName, String baseUnit, UUID storeId,
                                String storeName, String batchNumber, LocalDate expiryDate, double availableQuantity) {}

    public record Alerts(List<LowStockAlert> lowStock, List<ExpiringAlert> expiringBatches) {}

    public record Minimum(double reorderLevel, Double minimumQuantity, double effectiveMinimum) {}

    public Minimum minimum(UUID itemId, UUID storeId) {
        return jdbc.query("""
                SELECT i.reorder_level, a.minimum_quantity,
                       COALESCE(a.minimum_quantity, i.reorder_level) AS effective_minimum
                FROM item i LEFT JOIN pharmacy_stock_alert_setting a
                  ON a.item_id = i.id AND a.store_id = :storeId
                WHERE i.id = :itemId AND i.active = TRUE
                """, new MapSqlParameterSource().addValue("itemId", itemId).addValue("storeId", storeId),
                (rs, row) -> new Minimum(rs.getDouble("reorder_level"),
                        rs.getObject("minimum_quantity") == null ? null : rs.getDouble("minimum_quantity"),
                        rs.getDouble("effective_minimum"))).stream().findFirst()
                .orElseThrow(() -> new NoSuchElementException("Active medicine not found"));
    }

    /** Called inside the receipt transaction, after every accepted tranche has updated stock_balance. */
    public void captureReceipt(UUID itemId, UUID storeId) {
        // Serialize reference snapshots for concurrent receipts of the same
        // medicine and store. The second transaction sees the first one's
        // committed stock before choosing the new high-water value.
        jdbc.query("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))",
                new MapSqlParameterSource("key", itemId + ":" + storeId), rs -> null);
        jdbc.update("""
                INSERT INTO pharmacy_stock_alert_setting (item_id, store_id, reference_quantity)
                SELECT :itemId, :storeId, SUM(sb.quantity)
                FROM stock_balance sb JOIN stock_batch b ON b.id = sb.batch_id
                WHERE sb.item_id = :itemId AND sb.store_id = :storeId AND sb.quantity > 0
                  AND b.status = 'ACTIVE'
                  AND (b.expiry_date IS NULL OR b.expiry_date > (now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date)
                HAVING SUM(sb.quantity) > 0
                ON CONFLICT (item_id, store_id) DO UPDATE
                SET reference_quantity = GREATEST(
                    COALESCE(pharmacy_stock_alert_setting.reference_quantity, 0), EXCLUDED.reference_quantity),
                    updated_at = now()
                """, new MapSqlParameterSource().addValue("itemId", itemId).addValue("storeId", storeId));
    }

    @Transactional
    public void setMinimum(UUID itemId, UUID storeId, BigDecimal minimum, UUID actorId) {
        int changed = jdbc.update("""
                INSERT INTO pharmacy_stock_alert_setting (item_id, store_id, minimum_quantity, updated_by)
                SELECT i.id, :storeId, :minimum, :actorId FROM item i
                WHERE i.id = :itemId AND i.active = TRUE AND i.regulatory_schedule <> 'CONTROLLED'
                ON CONFLICT (item_id, store_id) DO UPDATE
                SET minimum_quantity = EXCLUDED.minimum_quantity, updated_by = EXCLUDED.updated_by,
                    updated_at = now()
                """, new MapSqlParameterSource().addValue("itemId", itemId).addValue("storeId", storeId)
                .addValue("minimum", minimum).addValue("actorId", actorId));
        if (changed == 0) throw new NoSuchElementException("Active medicine not found");
        audit.record(actorId, "STOCK_ALERT_MINIMUM_SET", "ITEM", itemId, null);
    }

    public Alerts alerts(List<UUID> storeIds) {
        if (storeIds.isEmpty()) return new Alerts(List.of(), List.of());
        var params = new MapSqlParameterSource("storeIds", storeIds);
        List<LowStockAlert> low = jdbc.query("""
                WITH candidates AS (
                  SELECT item_id, store_id FROM pharmacy_stock_alert_setting WHERE store_id IN (:storeIds)
                  UNION
                  SELECT item_id, store_id FROM stock_balance WHERE store_id IN (:storeIds)
                ), quantities AS (
                  SELECT c.item_id, c.store_id,
                         COALESCE(SUM(sb.quantity) FILTER (WHERE b.status = 'ACTIVE'
                           AND (b.expiry_date IS NULL OR b.expiry_date > (now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date)), 0) AS available
                  FROM candidates c
                  LEFT JOIN stock_balance sb ON sb.item_id = c.item_id AND sb.store_id = c.store_id
                  LEFT JOIN stock_batch b ON b.id = sb.batch_id
                  GROUP BY c.item_id, c.store_id
                )
                SELECT i.id AS item_id, i.code, i.name, i.unit AS base_unit, s.id AS store_id, s.name AS store_name,
                       q.available, a.reference_quantity, a.minimum_quantity,
                       COALESCE(a.minimum_quantity, i.reorder_level) AS effective_minimum,
                       COALESCE(q.available <= a.reference_quantity * 0.30, FALSE) AS percent_low,
                       q.available < COALESCE(a.minimum_quantity, i.reorder_level) AS minimum_low
                FROM quantities q
                JOIN item i ON i.id = q.item_id
                JOIN store s ON s.id = q.store_id
                LEFT JOIN pharmacy_stock_alert_setting a ON a.item_id = q.item_id AND a.store_id = q.store_id
                WHERE i.active AND i.regulatory_schedule <> 'CONTROLLED' AND s.active
                  AND (q.available <= a.reference_quantity * 0.30
                    OR q.available < COALESCE(a.minimum_quantity, i.reorder_level))
                ORDER BY i.name, s.name
                """, params, (rs, row) -> new LowStockAlert(
                (UUID) rs.getObject("item_id"), rs.getString("code"), rs.getString("name"), rs.getString("base_unit"),
                (UUID) rs.getObject("store_id"), rs.getString("store_name"), rs.getDouble("available"),
                rs.getObject("reference_quantity") == null ? null : rs.getDouble("reference_quantity"),
                rs.getObject("minimum_quantity") == null ? null : rs.getDouble("minimum_quantity"),
                rs.getDouble("effective_minimum"), rs.getBoolean("percent_low"), rs.getBoolean("minimum_low")));
        int windowDays = (int) settings.getDouble(EXPIRY_WINDOW_KEY);
        List<ExpiringAlert> expiring = jdbc.query("""
                SELECT b.id AS batch_id, i.id AS item_id, i.code, i.name, i.unit AS base_unit, s.id AS store_id,
                       s.name AS store_name, b.batch_number, b.expiry_date, sb.quantity
                FROM stock_balance sb
                JOIN stock_batch b ON b.id = sb.batch_id
                JOIN item i ON i.id = sb.item_id
                JOIN store s ON s.id = sb.store_id
                WHERE sb.store_id IN (:storeIds) AND sb.quantity > 0 AND b.status = 'ACTIVE'
                  AND i.active AND i.regulatory_schedule <> 'CONTROLLED' AND s.active
                  AND b.expiry_date > (now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date
                  AND b.expiry_date <= (now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date + :windowDays
                ORDER BY b.expiry_date, i.name
                """, new MapSqlParameterSource("storeIds", storeIds).addValue("windowDays", windowDays),
                (rs, row) -> new ExpiringAlert((UUID) rs.getObject("batch_id"), (UUID) rs.getObject("item_id"),
                        rs.getString("code"), rs.getString("name"), rs.getString("base_unit"), (UUID) rs.getObject("store_id"),
                        rs.getString("store_name"), rs.getString("batch_number"),
                        rs.getDate("expiry_date").toLocalDate(), rs.getDouble("quantity")));
        return new Alerts(low, expiring);
    }
}
