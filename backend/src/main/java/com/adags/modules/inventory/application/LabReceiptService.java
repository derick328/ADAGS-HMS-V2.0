package com.adags.modules.inventory.application;

import com.adags.modules.inventory.domain.*;
import com.adags.shared.kernel.DecimalQuantity;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.math.BigDecimal;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.HexFormat;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.UUID;

@Service
public class LabReceiptService {
    public record Line(UUID itemId, double quantity, String receivingUnit, String batchNumber,
                       LocalDate expiryDate, Long unitPurchaseCostMinor, String notes) { }
    public record Command(String idempotencyKey, UUID storeId, String source, String sourceName,
                          UUID supplierId, String deliveryNoteNumber, LocalDate receivedDate,
                          String notes, List<Line> lines) { }
    public record Result(UUID receiptId, String receiptNumber) { }

    private final NamedParameterJdbcTemplate jdbc;
    private final StoreRepository stores;
    private final ItemRepository items;
    private final StockBalanceRepository balances;
    private final StockMovementRepository movements;
    private final StockAlertService alerts;

    public LabReceiptService(NamedParameterJdbcTemplate jdbc, StoreRepository stores, ItemRepository items,
                             StockBalanceRepository balances, StockMovementRepository movements,
                             StockAlertService alerts) {
        this.jdbc=jdbc; this.stores=stores; this.items=items; this.balances=balances;
        this.movements=movements; this.alerts=alerts;
    }

    @Transactional
    public Result confirm(Command c, UUID actor) {
        if (c.idempotencyKey() == null || c.idempotencyKey().isBlank() || c.lines() == null || c.lines().isEmpty())
            throw new IllegalArgumentException("Receipt key and at least one item are required");
        if (!List.of("SUPPLIER","DONATION","OPENING_STOCK","OTHER").contains(c.source()))
            throw new IllegalArgumentException("Invalid stock source");
        if (c.sourceName() == null || c.sourceName().isBlank()) throw new IllegalArgumentException("Stock source name is required");
        LocalDate today=LocalDate.now(ZoneId.of("Africa/Dar_es_Salaam"));
        if (c.receivedDate() == null || c.receivedDate().isAfter(today)) throw new IllegalArgumentException("Invalid received date");
        Store store=stores.findById(c.storeId()).orElseThrow(() -> new NoSuchElementException("Store not found"));
        if (!store.active() || !store.type().equals("LAB")) throw new IllegalArgumentException("An active laboratory store is required");
        String fingerprint=fingerprint(c);
        var keyParams=new MapSqlParameterSource("key", c.idempotencyKey());
        List<Result> prior=jdbc.query("SELECT id,receipt_number,request_fingerprint FROM stock_receipt WHERE idempotency_key=:key",
                keyParams, (rs,row) -> {
                    if (!fingerprint.equals(rs.getString("request_fingerprint")))
                        throw new IllegalArgumentException("Receipt key was used for another request");
                    return new Result((UUID)rs.getObject("id"),rs.getString("receipt_number"));
                });
        if (!prior.isEmpty()) return prior.getFirst();
        UUID receiptId=UUID.randomUUID();
        String receiptNumber="LAB-"+receiptId.toString().substring(0,8).toUpperCase();
        List<UUID> inserted=jdbc.query("""
                INSERT INTO stock_receipt(id,facility_id,store_id,supplier_id,receipt_number,invoice_number,
                    delivery_note_number,invoice_date,delivery_date,notes,idempotency_key,request_fingerprint,
                    received_by,total_received_cost_minor,total_accepted_cost_minor,currency_code,stock_source,source_name)
                VALUES (:id,:facility,:store,:supplier,:number,NULL,:delivery,NULL,:date,:notes,:key,:fingerprint,
                    :actor,NULL,NULL,'TZS',:source,:sourceName)
                ON CONFLICT (idempotency_key) DO NOTHING RETURNING id
                """, new MapSqlParameterSource().addValue("id",receiptId).addValue("facility",store.facilityId())
                .addValue("store",store.id()).addValue("supplier",c.supplierId()).addValue("number",receiptNumber)
                .addValue("delivery",c.deliveryNoteNumber() == null ? "" : c.deliveryNoteNumber())
                .addValue("date",c.receivedDate()).addValue("notes",c.notes()).addValue("key",c.idempotencyKey())
                .addValue("fingerprint",fingerprint).addValue("actor",actor).addValue("source",c.source())
                .addValue("sourceName",c.sourceName()), (rs,row) -> (UUID)rs.getObject("id"));
        if (inserted.isEmpty()) return jdbc.query("SELECT id,receipt_number,request_fingerprint FROM stock_receipt WHERE idempotency_key=:key",
                keyParams, (rs,row) -> {
                    if (!fingerprint.equals(rs.getString("request_fingerprint"))) throw new IllegalArgumentException("Receipt key was used for another request");
                    return new Result((UUID)rs.getObject("id"),rs.getString("receipt_number"));
                }).getFirst();
        int lineNumber=0;
        long total=0;
        boolean allCostsKnown=true;
        for (Line line:c.lines()) {
            Item item=items.findById(line.itemId()).orElseThrow(() -> new NoSuchElementException("Item not found"));
            if (!item.active()) throw new IllegalArgumentException("Inactive item cannot be received");
            if (!Double.isFinite(line.quantity()) || line.quantity()<=0) throw new IllegalArgumentException("Quantity must be positive");
            if (line.unitPurchaseCostMinor()!=null && line.unitPurchaseCostMinor()<0) throw new IllegalArgumentException("Cost must be nonnegative");
            var profile=jdbc.query("SELECT receiving_unit,base_units_per_package FROM lab_item_profile WHERE item_id=:item",
                    new MapSqlParameterSource("item",item.id()),(rs,row) -> new Object[]{rs.getString(1),rs.getDouble(2)});
            if (profile.isEmpty()) throw new IllegalArgumentException("Laboratory item profile is required");
            String receivingUnit=(String)profile.getFirst()[0];
            double factor=(double)profile.getFirst()[1];
            if (!receivingUnit.equalsIgnoreCase(line.receivingUnit())) throw new IllegalArgumentException("Receiving unit does not match item package");
            double baseQuantity=DecimalQuantity.multiply(line.quantity(),factor);
            DecimalQuantity.requireForUnit(baseQuantity,item.unit());
            if (line.expiryDate()!=null && !line.expiryDate().isAfter(today)) throw new IllegalArgumentException("Received batch is expired");
            UUID lineId=UUID.randomUUID();
            String batchNumber=line.batchNumber()==null || line.batchNumber().isBlank() ? "UNBATCHED-"+lineId.toString() : line.batchNumber().trim();
            Long cost=line.unitPurchaseCostMinor()==null ? null : BigDecimal.valueOf(line.quantity())
                    .multiply(BigDecimal.valueOf(line.unitPurchaseCostMinor())).longValueExact();
            if (cost==null) allCostsKnown=false; else total=Math.addExact(total,cost);
            boolean baseUnitCostKnown=cost!=null && BigDecimal.valueOf(cost)
                    .remainder(BigDecimal.valueOf(baseQuantity)).signum()==0;
            var p=new MapSqlParameterSource().addValue("id",lineId).addValue("receipt",receiptId).addValue("number",++lineNumber)
                    .addValue("item",item.id()).addValue("unit",receivingUnit).addValue("factor",factor)
                    .addValue("quantity",line.quantity()).addValue("base",baseQuantity).addValue("batch",batchNumber)
                    .addValue("expiry",line.expiryDate()).addValue("cost",line.unitPurchaseCostMinor())
                    .addValue("total",cost).addValue("notes",line.notes());
            jdbc.update("""
                    INSERT INTO stock_receipt_line(id,receipt_id,line_number,item_id,purchase_unit,quantity_in_base_units,
                        received_quantity,accepted_quantity,rejected_quantity,missing_quantity,accepted_base_quantity,
                        rejected_base_quantity,batch_number,expiry_date,unit_purchase_cost_minor,received_cost_minor,
                        accepted_cost_minor,notes)
                    VALUES (:id,:receipt,:number,:item,:unit,:factor,:quantity,:quantity,0,0,:base,0,:batch,:expiry,
                        :cost,:total,:total,:notes)
                    """,p);
            UUID batchId=UUID.randomUUID();
            jdbc.update("""
                    INSERT INTO stock_batch(id,item_id,store_id,batch_number,expiry_date,unit_cost_amount_minor,
                        supplier_id,delivery_note_ref,received_by,notes,receipt_line_id,cost_known)
                    VALUES (:batchId,:item,:store,:batch,:expiry,:unitCost,:supplier,:delivery,:actor,:notes,:lineId,:known)
                    """,new MapSqlParameterSource().addValue("batchId",batchId).addValue("item",item.id())
                    .addValue("store",store.id()).addValue("batch",batchNumber).addValue("expiry",line.expiryDate())
                    .addValue("unitCost",baseUnitCostKnown ? BigDecimal.valueOf(cost)
                            .divideToIntegralValue(BigDecimal.valueOf(baseQuantity)).longValueExact() : 0)
                    .addValue("supplier",c.supplierId()).addValue("delivery",c.deliveryNoteNumber()==null || c.deliveryNoteNumber().isBlank() ? receiptNumber : c.deliveryNoteNumber())
                    .addValue("actor",actor).addValue("notes",line.notes()).addValue("lineId",lineId)
                    .addValue("known",baseUnitCostKnown));
            balances.applyDelta(item.id(),batchId,store.id(),baseQuantity);
            movements.insert(StockMovement.record(item.id(),batchId,store.id(),baseQuantity,
                    MovementType.RECEIPT,"STOCK_RECEIPT",receiptId,actor));
            alerts.captureReceipt(item.id(),store.id());
        }
        jdbc.update("UPDATE stock_receipt SET total_received_cost_minor=:total,total_accepted_cost_minor=:total WHERE id=:id",
                new MapSqlParameterSource().addValue("total",allCostsKnown ? total : null).addValue("id",receiptId));
        return new Result(receiptId,receiptNumber);
    }

    private String fingerprint(Command c) {
        try {
            String source=c.storeId()+"|"+c.source()+"|"+c.sourceName()+"|"+c.supplierId()+"|"+
                    c.deliveryNoteNumber()+"|"+c.receivedDate()+"|"+c.notes()+"|"+c.lines();
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(source.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }
}
