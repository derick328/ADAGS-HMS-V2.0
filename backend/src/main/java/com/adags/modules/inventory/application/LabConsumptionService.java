package com.adags.modules.inventory.application;

import com.adags.modules.inventory.domain.*;
import com.adags.shared.kernel.DecimalQuantity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.HexFormat;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.UUID;

@Service
public class LabConsumptionService {
    public record Line(UUID itemId, UUID batchId, double quantity, String note) { }
    public record Command(String idempotencyKey, UUID storeId, UUID labOrderId, UUID specimenId,
                          String category, String reason, List<Line> lines) { }
    public record RecordedLine(UUID id, UUID itemId, UUID batchId, double quantity, double remainingQuantity,
                               UUID movementId) { }
    public record Result(UUID id, List<RecordedLine> lines) { }

    private final NamedParameterJdbcTemplate jdbc;
    private final StoreRepository stores;
    private final ItemRepository items;
    private final StockBatchRepository batches;
    private final StockBalanceRepository balances;
    private final StockMovementRepository movements;

    public LabConsumptionService(NamedParameterJdbcTemplate jdbc, StoreRepository stores, ItemRepository items,
                                 StockBatchRepository batches, StockBalanceRepository balances,
                                 StockMovementRepository movements) {
        this.jdbc = jdbc;
        this.stores = stores;
        this.items = items;
        this.batches = batches;
        this.balances = balances;
        this.movements = movements;
    }

    @Transactional
    public Result confirm(Command command, UUID actorId) {
        if (command.idempotencyKey() == null || command.idempotencyKey().isBlank())
            throw new IllegalArgumentException("Idempotency key is required");
        if (command.lines() == null) throw new IllegalArgumentException("Lines are required");
        if (!List.of("TEST", "GENERAL", "WASTAGE", "NONE_USED").contains(command.category()))
            throw new IllegalArgumentException("Invalid consumption category");
        if (List.of("GENERAL", "WASTAGE").contains(command.category()) &&
                (command.reason() == null || command.reason().isBlank()))
            throw new IllegalArgumentException("A reason is required");
        if (command.category().equals("NONE_USED") != command.lines().isEmpty())
            throw new IllegalArgumentException("No-items-used events must have no lines; other events need lines");
        Store store = stores.findById(command.storeId()).orElseThrow(() -> new NoSuchElementException("Store not found"));
        if (!store.active() || !store.type().equals("LAB")) throw new IllegalArgumentException("An active laboratory store is required");
        UUID testId = null;
        String testName = null;
        if (command.category().equals("TEST") || command.category().equals("NONE_USED")) {
            record Attempt(UUID testId, UUID facilityId, String testName) { }
            var attempt=jdbc.query("""
                    SELECT o.lab_test_id,o.facility_id,t.name test_name FROM lab_order o
                    JOIN specimen s ON s.lab_order_id=o.id
                    JOIN lab_test t ON t.id=o.lab_test_id
                    WHERE o.id=:order AND s.id=:specimen
                    """,new MapSqlParameterSource().addValue("order",command.labOrderId())
                    .addValue("specimen",command.specimenId()),(rs,row) -> new Attempt(
                    (UUID)rs.getObject("lab_test_id"),(UUID)rs.getObject("facility_id"),rs.getString("test_name")))
                    .stream().findFirst().orElseThrow(() -> new NoSuchElementException("Test attempt not found"));
            if (!attempt.facilityId().equals(store.facilityId()))
                throw new IllegalArgumentException("Test attempt and laboratory store do not match");
            testId = attempt.testId();
            testName = attempt.testName();
            Long priorAttempt = jdbc.queryForObject("""
                    SELECT count(*) FROM lab_consumption_event WHERE specimen_id=:specimen
                      AND category IN ('TEST','NONE_USED') AND idempotency_key<>:key
                    """, new MapSqlParameterSource().addValue("specimen",command.specimenId())
                    .addValue("key",command.idempotencyKey()), Long.class);
            if (priorAttempt != null && priorAttempt > 0)
                throw new IllegalArgumentException("Consumption was already recorded for this test attempt");
        } else if (command.labOrderId() != null || command.specimenId() != null)
            throw new IllegalArgumentException("Only test consumption may reference a laboratory order");

        String fingerprint = fingerprint(command);
        var params = new MapSqlParameterSource().addValue("key", command.idempotencyKey())
                .addValue("fingerprint", fingerprint).addValue("store", store.id())
                .addValue("order", command.labOrderId()).addValue("specimen", command.specimenId())
                .addValue("category", command.category()).addValue("reason", command.reason())
                .addValue("actor", actorId);
        List<UUID> created = jdbc.query("""
                INSERT INTO lab_consumption_event(idempotency_key,request_fingerprint,store_id,lab_order_id,
                    specimen_id,category,reason,actor_id)
                VALUES (:key,:fingerprint,:store,:order,:specimen,:category,:reason,:actor)
                ON CONFLICT (idempotency_key) DO NOTHING RETURNING id
                """, params, (rs, row) -> (UUID) rs.getObject("id"));
        if (created.isEmpty()) {
            String prior = jdbc.queryForObject("SELECT request_fingerprint FROM lab_consumption_event WHERE idempotency_key=:key",
                    params, String.class);
            if (!fingerprint.equals(prior)) throw new IllegalArgumentException("Idempotency key was used for another request");
            return findByKey(command.idempotencyKey());
        }
        UUID eventId = created.getFirst();
        for (Line line : command.lines()) {
            Item item = items.findById(line.itemId()).orElseThrow(() -> new NoSuchElementException("Item not found"));
            if (!item.active()) throw new IllegalArgumentException("Item is inactive");
            DecimalQuantity.require(line.quantity());
            DecimalQuantity.requireForUnit(line.quantity(), item.unit());
            if (line.quantity() <= 0) throw new IllegalArgumentException("Quantity must be positive");
            StockBatch batch = batches.findById(line.batchId()).orElseThrow(() -> new NoSuchElementException("Batch not found"));
            Store origin=stores.findById(batch.storeId()).orElseThrow(() -> new NoSuchElementException("Batch store not found"));
            if (!batch.itemId().equals(item.id()) || batch.status() != StockBatchStatus.ACTIVE ||
                    !origin.facilityId().equals(store.facilityId()) ||
                    batch.isExpiredAsOf(LocalDate.now(ZoneId.of("Africa/Dar_es_Salaam"))))
                throw new IllegalArgumentException("Batch does not belong to this item or is unavailable");
            double remaining = balances.applyDelta(item.id(), batch.id(), store.id(), -line.quantity());
            StockMovement movement = movements.insert(StockMovement.record(item.id(), batch.id(), store.id(),
                    -line.quantity(), MovementType.LAB_CONSUMPTION, "LAB_CONSUMPTION", eventId, actorId));
            jdbc.update("""
                    INSERT INTO lab_consumption_line(event_id,item_id,batch_id,movement_id,quantity,item_name,
                        item_code,unit,batch_number,lab_test_id,lab_test_name,note,remaining_quantity)
                    VALUES (:event,:item,:batch,:movement,:quantity,:name,:code,:unit,:batchNumber,:test,:testName,:note,:remaining)
                    """, new MapSqlParameterSource().addValue("event", eventId).addValue("item", item.id())
                    .addValue("batch", batch.id()).addValue("movement", movement.id())
                    .addValue("quantity", line.quantity()).addValue("name", item.name()).addValue("code", item.code())
                    .addValue("unit", item.unit()).addValue("batchNumber", batch.batchNumber())
                    .addValue("test", testId).addValue("testName",testName)
                    .addValue("note", line.note()).addValue("remaining", remaining));
        }
        if (command.category().equals("TEST") || command.category().equals("NONE_USED")) {
            List<UUID> submitted = jdbc.query("""
                    SELECT id FROM lab_result WHERE lab_order_id=:order AND specimen_id=:specimen
                    ORDER BY entered_at ASC LIMIT 1
                    """, new MapSqlParameterSource().addValue("order", command.labOrderId())
                    .addValue("specimen", command.specimenId()), (rs, row) -> (UUID) rs.getObject("id"));
            if (!submitted.isEmpty()) linkResult(command.labOrderId(), command.specimenId(), submitted.getFirst());
        }
        return findByKey(command.idempotencyKey());
    }

    private Result findByKey(String key) {
        UUID id = jdbc.queryForObject("SELECT id FROM lab_consumption_event WHERE idempotency_key=:key",
                new MapSqlParameterSource("key", key), UUID.class);
        List<RecordedLine> lines = jdbc.query("""
                SELECT id,item_id,batch_id,quantity,remaining_quantity,movement_id
                FROM lab_consumption_line WHERE event_id=:id ORDER BY id
                """, new MapSqlParameterSource("id", id), (rs, row) -> new RecordedLine(
                (UUID) rs.getObject("id"), (UUID) rs.getObject("item_id"), (UUID) rs.getObject("batch_id"),
                rs.getDouble("quantity"), rs.getDouble("remaining_quantity"), (UUID) rs.getObject("movement_id")));
        return new Result(id, lines);
    }

    /** Submission links already deducted lines; it never changes stock. */
    public void linkResult(UUID orderId, UUID specimenId, UUID resultId) {
        var p = new MapSqlParameterSource().addValue("order", orderId).addValue("specimen", specimenId)
                .addValue("result", resultId);
        jdbc.update("""
                UPDATE lab_consumption_event SET result_id=:result
                WHERE lab_order_id=:order AND specimen_id=:specimen AND result_id IS NULL
                """, p);
        record Trace(UUID id, UUID batchId, double quantity, String note) { }
        List<Trace> traces = jdbc.query("""
                SELECT l.id,l.batch_id,l.quantity,l.note FROM lab_consumption_line l
                JOIN lab_consumption_event e ON e.id=l.event_id
                WHERE e.lab_order_id=:order AND e.specimen_id=:specimen AND e.result_id=:result
                ORDER BY l.id
                """, p, (rs, row) -> new Trace((UUID) rs.getObject("id"),
                (UUID) rs.getObject("batch_id"), rs.getDouble("quantity"), rs.getString("note")));
        for (Trace trace : traces) {
            var line = new MapSqlParameterSource().addValue("result", resultId).addValue("line", trace.id())
                    .addValue("batch", trace.batchId()).addValue("quantity", trace.quantity())
                    .addValue("note", trace.note());
            jdbc.update("""
                    UPDATE lab_result_reagent SET lab_consumption_line_id=:line
                    WHERE id=(SELECT id FROM lab_result_reagent
                              WHERE result_id=:result AND stock_batch_id=:batch AND quantity_used=:quantity
                                AND lab_consumption_line_id IS NULL ORDER BY created_at,id LIMIT 1)
                      AND NOT EXISTS (SELECT 1 FROM lab_result_reagent WHERE lab_consumption_line_id=:line)
                    """, line);
            jdbc.update("""
                    INSERT INTO lab_result_reagent(result_id,stock_batch_id,quantity_used,note,lab_consumption_line_id)
                    SELECT :result,:batch,:quantity,:note,:line
                    WHERE NOT EXISTS (SELECT 1 FROM lab_result_reagent WHERE lab_consumption_line_id=:line)
                    ON CONFLICT (lab_consumption_line_id) DO NOTHING
                    """, line);
        }
    }

    private String fingerprint(Command c) {
        try {
            var digest = MessageDigest.getInstance("SHA-256");
            String source = c.storeId() + "|" + c.labOrderId() + "|" + c.specimenId() + "|" + c.category() + "|" +
                    c.reason() + "|" + c.lines();
            return HexFormat.of().formatHex(digest.digest(source.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }
}
