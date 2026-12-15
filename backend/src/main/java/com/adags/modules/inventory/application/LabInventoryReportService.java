package com.adags.modules.inventory.application;

import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

@Service
public class LabInventoryReportService {
    public record ConsumptionRow(String occurredAt, String itemName, String batchNumber, double quantity,
                                 String unit, String category, String testName, String technician,
                                 String orderReference, String reason, Long estimatedCostMinor) { }
    public record ReceiptRow(String receivedAt, String receiptNumber, String source, String itemName,
                             String batchNumber, double quantity, String unit, Long costMinor) { }
    public record TestCoverage(String testName, long recorded, long noneUsed, long unrecorded) { }
    public record DiscrepancyRow(String receivedAt, String requestId, double releasedQuantity,
                                 double receivedQuantity, String note) { }
    public record RequestRow(String requestedAt,String requestId,String itemName,double requestedQuantity,
                             double issuedQuantity,double receivedQuantity,String status) { }
    public record AdjustmentRow(String requestedAt,String batchNumber,String itemName,String type,
                                double quantityDelta,String reason,String status) { }
    public record Report(List<ConsumptionRow> consumption, List<ReceiptRow> receipts,
                         List<TestCoverage> testCoverage, List<DiscrepancyRow> discrepancies,
                         List<RequestRow> requests, List<AdjustmentRow> adjustmentRows,
                         long stockRequests, long adjustments,
                         Long totalReceiptCostMinor, boolean costsComplete) { }

    private final NamedParameterJdbcTemplate jdbc;
    public LabInventoryReportService(NamedParameterJdbcTemplate jdbc) { this.jdbc=jdbc; }

    public Report report(UUID storeId, LocalDate from, LocalDate to) {
        if (from==null || to==null || to.isBefore(from) || from.plusYears(2).isBefore(to))
            throw new IllegalArgumentException("Choose a date range of at most two years");
        var p=new MapSqlParameterSource().addValue("store",storeId).addValue("from",from).addValue("to",to.plusDays(1));
        List<ConsumptionRow> consumed=jdbc.query("""
                SELECT e.occurred_at::text occurred_at,l.item_name,l.batch_number,l.quantity,l.unit,e.category,
                       coalesce(l.lab_test_name,t.name) test_name,u.username technician,e.lab_order_id::text order_ref,
                       coalesce(l.note,e.reason) reason,
                       CASE WHEN rl.accepted_cost_minor IS NOT NULL AND rl.accepted_base_quantity>0
                                 THEN round(l.quantity*rl.accepted_cost_minor/rl.accepted_base_quantity)::bigint
                            WHEN b.cost_known THEN (l.quantity*b.unit_cost_amount_minor)::bigint END estimated_cost
                FROM lab_consumption_event e JOIN lab_consumption_line l ON l.event_id=e.id
                JOIN stock_batch b ON b.id=l.batch_id
                LEFT JOIN stock_receipt_line rl ON rl.id=b.receipt_line_id
                LEFT JOIN lab_test t ON t.id=l.lab_test_id
                JOIN app_user u ON u.id=e.actor_id
                WHERE e.store_id=:store AND e.occurred_at>=:from AND e.occurred_at<:to
                ORDER BY e.occurred_at DESC
                """,p,(rs,row) -> new ConsumptionRow(rs.getString("occurred_at"),rs.getString("item_name"),
                rs.getString("batch_number"),rs.getDouble("quantity"),rs.getString("unit"),rs.getString("category"),
                rs.getString("test_name"),rs.getString("technician"),rs.getString("order_ref"),
                rs.getString("reason"),rs.getObject("estimated_cost",Long.class)));
        List<ReceiptRow> receipts=jdbc.query("""
                SELECT r.confirmed_at::text received_at,r.receipt_number,r.stock_source,i.name item_name,
                       l.batch_number,l.accepted_base_quantity,i.unit,l.accepted_cost_minor
                FROM stock_receipt r JOIN stock_receipt_line l ON l.receipt_id=r.id
                JOIN item i ON i.id=l.item_id
                WHERE r.store_id=:store AND r.confirmed_at>=:from AND r.confirmed_at<:to
                ORDER BY r.confirmed_at DESC
                """,p,(rs,row) -> new ReceiptRow(rs.getString("received_at"),rs.getString("receipt_number"),
                rs.getString("stock_source"),rs.getString("item_name"),rs.getString("batch_number"),
                rs.getDouble("accepted_base_quantity"),rs.getString("unit"),rs.getObject("accepted_cost_minor",Long.class)));
        List<TestCoverage> coverage=jdbc.query("""
                SELECT t.name,
                  count(*) FILTER (WHERE e.category='TEST') recorded,
                  count(*) FILTER (WHERE e.category='NONE_USED') none_used,
                  count(*) FILTER (WHERE e.id IS NULL) unrecorded
                FROM lab_result r JOIN lab_order o ON o.id=r.lab_order_id JOIN lab_test t ON t.id=o.lab_test_id
                LEFT JOIN lab_consumption_event e ON e.result_id=r.id
                WHERE o.facility_id=(SELECT facility_id FROM store WHERE id=:store)
                  AND r.entered_at>=:from AND r.entered_at<:to
                GROUP BY t.id,t.name ORDER BY t.name
                """,p,(rs,row) -> new TestCoverage(rs.getString("name"),rs.getLong("recorded"),
                rs.getLong("none_used"),rs.getLong("unrecorded")));
        List<DiscrepancyRow> discrepancies=jdbc.query("""
                SELECT r.received_at::text received_at,r.request_id::text request_id,
                       q.released_quantity,q.received_quantity,r.discrepancy_note
                FROM lab_stock_request_receipt r JOIN lab_stock_request q ON q.id=r.request_id
                WHERE q.requesting_store_id=:store AND r.discrepancy_note IS NOT NULL
                  AND r.received_at>=:from AND r.received_at<:to
                ORDER BY r.received_at DESC
                """,p,(rs,row) -> new DiscrepancyRow(rs.getString("received_at"),rs.getString("request_id"),
                rs.getDouble("released_quantity"),rs.getDouble("received_quantity"),rs.getString("discrepancy_note")));
        List<RequestRow> requestRows=jdbc.query("""
                SELECT q.requested_at::text requested_at,q.id::text request_id,i.name item_name,
                       q.requested_quantity,q.released_quantity,q.received_quantity,q.status
                FROM lab_stock_request q JOIN item i ON i.id=q.item_id
                WHERE q.requesting_store_id=:store AND q.requested_at>=:from AND q.requested_at<:to
                ORDER BY q.requested_at DESC
                """,p,(rs,row) -> new RequestRow(rs.getString("requested_at"),rs.getString("request_id"),
                rs.getString("item_name"),rs.getDouble("requested_quantity"),rs.getDouble("released_quantity"),
                rs.getDouble("received_quantity"),rs.getString("status")));
        List<AdjustmentRow> adjustmentRows=jdbc.query("""
                SELECT a.requested_at::text requested_at,b.batch_number,i.name item_name,
                       a.adjustment_type,a.quantity_delta,a.reason,a.status
                FROM stock_adjustment a JOIN stock_batch b ON b.id=a.batch_id JOIN item i ON i.id=a.item_id
                WHERE a.store_id=:store AND a.requested_at>=:from AND a.requested_at<:to
                ORDER BY a.requested_at DESC
                """,p,(rs,row) -> new AdjustmentRow(rs.getString("requested_at"),rs.getString("batch_number"),
                rs.getString("item_name"),rs.getString("adjustment_type"),rs.getDouble("quantity_delta"),
                rs.getString("reason"),rs.getString("status")));
        Long requests=jdbc.queryForObject("""
                SELECT count(*) FROM lab_stock_request WHERE requesting_store_id=:store
                  AND requested_at>=:from AND requested_at<:to
                """,p,Long.class);
        Long adjustments=jdbc.queryForObject("""
                SELECT count(*) FROM stock_adjustment WHERE store_id=:store
                  AND requested_at>=:from AND requested_at<:to
                """,p,Long.class);
        long knownTotal=0; boolean complete=true;
        for (ReceiptRow r:receipts) {
            if (r.costMinor()==null) complete=false;
            else knownTotal=Math.addExact(knownTotal,r.costMinor());
        }
        return new Report(consumed,receipts,coverage,discrepancies,requestRows,adjustmentRows,
                requests==null?0:requests,adjustments==null?0:adjustments,
                complete?knownTotal:null,complete);
    }
}
