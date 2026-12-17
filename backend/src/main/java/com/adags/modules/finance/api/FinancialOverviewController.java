package com.adags.modules.finance.api;

import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuthorizationService;
import com.adags.shared.authz.AuditRecorder;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.Instant;
import java.time.ZoneId;
import java.util.*;

@RestController
@RequestMapping("/api/finance/overview")
public class FinancialOverviewController {
    private static final ZoneId ZONE = ZoneId.of("Africa/Dar_es_Salaam");
    private static final List<String> DEPARTMENTS = List.of("PHARMACY", "LABORATORY", "SURGERY_PROCEDURES", "WARDS", "CONSULTATION_CLINICS");
    private final NamedParameterJdbcTemplate jdbc;
    private final AuthorizationService authorization;
    private final AuditRecorder audit;

    public FinancialOverviewController(NamedParameterJdbcTemplate jdbc, AuthorizationService authorization, AuditRecorder audit) {
        this.jdbc = jdbc;
        this.authorization = authorization;
        this.audit = audit;
    }

    public record Mapping(UUID serviceItemId, String department) {}
    public record Procurement(UUID id, String department, String itemName, String receiptNumber,
                              String batchNumber, String supplier, double quantity, String purchaseUnit,
                              Long unitPurchaseCostMinor, Long totalCostMinor, String costingStatus,
                              Instant receivedAt, UUID recordedBy) {}
    public record ManualExpense(UUID id, String title, String category, String department,
                                long amountMinor, LocalDate expenseDate, String paidTo, String status) {}
    public record MonthlyTrend(LocalDate month, long collectedMinor, long expensesMinor, long balanceMinor) {}
    public record RecentTransaction(String source, UUID id, String reference, String department,
                                    long amountMinor, Instant occurredAt) {}

    @GetMapping("/trend")
    public List<MonthlyTrend> trend(@RequestParam UUID facilityId,
                                   @RequestParam @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate from,
                                   @RequestParam @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate to,
                                   @AuthenticationPrincipal Actor actor) {
        require(actor,"FINANCIAL_REPORT_READ");
        if (to.isBefore(from) || from.plusYears(10).isBefore(to)) throw new IllegalArgumentException("Invalid reporting period");
        return jdbc.query("""
            WITH flow AS (
              SELECT date_trunc('month',p.received_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date month,
                     sum(pa.amount_minor-pa.refunded_minor) collected,0::bigint expense
              FROM payment_allocation pa JOIN payment p ON p.id=pa.payment_id
              JOIN invoice_line il ON il.id=pa.invoice_line_id JOIN invoice i ON i.id=il.invoice_id
              WHERE i.facility_id=:facility AND i.state<>'VOID' AND p.status='SETTLED'
                AND (p.received_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date BETWEEN :from AND :to
              GROUP BY 1
              UNION ALL
              SELECT date_trunc('month',r.confirmed_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date,
                     0::bigint,sum(fp.cost_minor)
              FROM financial_procurement fp JOIN stock_receipt_line l ON l.id=fp.receipt_line_id
              JOIN stock_receipt r ON r.id=l.receipt_id
              WHERE r.facility_id=:facility AND (r.confirmed_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date BETWEEN :from AND :to
              GROUP BY 1
              UNION ALL
              SELECT date_trunc('month',expense_date)::date,0::bigint,sum(amount_minor)
              FROM expense WHERE facility_id=:facility AND status='APPROVED' AND expense_date BETWEEN :from AND :to
              GROUP BY 1
            ) SELECT month,coalesce(sum(collected),0) collected,coalesce(sum(expense),0) expense
              FROM flow GROUP BY month ORDER BY month
            """,new MapSqlParameterSource().addValue("facility",facilityId).addValue("from",from).addValue("to",to),
                (rs,n)->new MonthlyTrend(rs.getDate("month").toLocalDate(),rs.getLong("collected"),
                    rs.getLong("expense"),rs.getLong("collected")-rs.getLong("expense")));
    }

    @GetMapping("/recent")
    public List<RecentTransaction> recent(@RequestParam UUID facilityId,
                                          @AuthenticationPrincipal Actor actor) {
        require(actor,"FINANCIAL_REPORT_READ");
        return jdbc.query("""
            SELECT source,id,reference,department,amount,occurred FROM (
              SELECT 'COLLECTION' source,pa.id,coalesce(i.invoice_number,'') reference,
                     il.financial_department department,pa.amount_minor-pa.refunded_minor amount,p.received_at occurred
              FROM payment_allocation pa JOIN payment p ON p.id=pa.payment_id
              JOIN invoice_line il ON il.id=pa.invoice_line_id JOIN invoice i ON i.id=il.invoice_id
              WHERE i.facility_id=:facility AND i.state<>'VOID' AND p.status='SETTLED'
              UNION ALL
              SELECT 'PROCUREMENT',fp.id,r.receipt_number,fp.department,fp.cost_minor,r.confirmed_at
              FROM financial_procurement fp JOIN stock_receipt_line l ON l.id=fp.receipt_line_id
              JOIN stock_receipt r ON r.id=l.receipt_id WHERE r.facility_id=:facility AND fp.cost_minor IS NOT NULL
              UNION ALL
              SELECT 'MANUAL_EXPENSE',e.id,coalesce(e.receipt_number,''),e.financial_department,
                     e.amount_minor,e.approved_at
              FROM expense e WHERE e.facility_id=:facility AND e.status='APPROVED'
            ) transactions ORDER BY occurred DESC LIMIT 20
            """,new MapSqlParameterSource("facility",facilityId),
                (rs,n)->new RecentTransaction(rs.getString("source"),(UUID)rs.getObject("id"),
                    rs.getString("reference"),rs.getString("department"),rs.getLong("amount"),
                    rs.getTimestamp("occurred").toInstant()));
    }

    @GetMapping("/manual-expenses")
    public List<ManualExpense> manualExpenses(@RequestParam UUID facilityId,
                                              @RequestParam(defaultValue="APPROVED") String status,
                                              @RequestParam(defaultValue="50") int limit,
                                              @AuthenticationPrincipal Actor actor) {
        require(actor,"FINANCIAL_REPORT_READ");
        if (!Set.of("DRAFT","PENDING_APPROVAL","APPROVED","VOID").contains(status) || limit<1 || limit>200)
            throw new IllegalArgumentException("Invalid expense filter");
        return jdbc.query("""
            SELECT id,title,category,financial_department,amount_minor,expense_date,paid_to,status
            FROM expense WHERE facility_id=:facility AND status=:status
            ORDER BY expense_date DESC,created_at DESC LIMIT :limit
            """,new MapSqlParameterSource().addValue("facility",facilityId).addValue("status",status).addValue("limit",limit),
                (rs,n)->new ManualExpense((UUID)rs.getObject("id"),rs.getString("title"),rs.getString("category"),
                    rs.getString("financial_department"),rs.getLong("amount_minor"),
                    rs.getDate("expense_date").toLocalDate(),rs.getString("paid_to"),rs.getString("status")));
    }

    @GetMapping("/procurement")
    public List<Procurement> procurement(@RequestParam UUID facilityId,
                                         @RequestParam(defaultValue="50") int limit,
                                         @AuthenticationPrincipal Actor actor) {
        require(actor,"FINANCIAL_REPORT_READ");
        if (limit<1 || limit>200) throw new IllegalArgumentException("Limit must be between 1 and 200");
        return jdbc.query("""
            SELECT fp.id,fp.department,i.name item_name,r.receipt_number,l.batch_number,
                   coalesce(s.name,r.source_name) supplier,l.accepted_quantity,l.purchase_unit,
                   l.unit_purchase_cost_minor,fp.cost_minor,fp.costing_status,r.confirmed_at,r.received_by
            FROM financial_procurement fp JOIN stock_receipt_line l ON l.id=fp.receipt_line_id
            JOIN stock_receipt r ON r.id=l.receipt_id JOIN item i ON i.id=l.item_id
            LEFT JOIN supplier s ON s.id=r.supplier_id
            WHERE r.facility_id=:facility ORDER BY r.confirmed_at DESC,l.line_number LIMIT :limit
            """,new MapSqlParameterSource().addValue("facility",facilityId).addValue("limit",limit),
                (rs,n)->new Procurement((UUID)rs.getObject("id"),rs.getString("department"),
                    rs.getString("item_name"),rs.getString("receipt_number"),rs.getString("batch_number"),
                    rs.getString("supplier"),rs.getDouble("accepted_quantity"),rs.getString("purchase_unit"),
                    rs.getObject("unit_purchase_cost_minor",Long.class),rs.getObject("cost_minor",Long.class),
                    rs.getString("costing_status"),rs.getTimestamp("confirmed_at").toInstant(),
                    (UUID)rs.getObject("received_by")));
    }

    @PutMapping("/mappings/{serviceItemId}")
    @Transactional
    public Mapping mapItem(@PathVariable UUID serviceItemId, @RequestBody Mapping input,
                           @AuthenticationPrincipal Actor actor) {
        require(actor, "FINANCIAL_MAPPING_MANAGE");
        if (input == null || !DEPARTMENTS.contains(input.department()))
            throw new IllegalArgumentException("Invalid financial department");
        int changed=jdbc.update("""
            INSERT INTO financial_item_mapping(service_item_id,department,changed_by)
            SELECT id,:department,:actor FROM service_item WHERE id=:item
            ON CONFLICT(service_item_id) DO UPDATE SET department=excluded.department,
                changed_by=excluded.changed_by,changed_at=now()
            """, new MapSqlParameterSource().addValue("item",serviceItemId)
                .addValue("department",input.department()).addValue("actor",actor.userId()));
        if (changed==0) throw new NoSuchElementException("Catalogue item not found");
        audit.record(actor.userId(),"FINANCIAL_MAPPING_CHANGED","SERVICE_ITEM",serviceItemId,null);
        return new Mapping(serviceItemId,input.department());
    }

    public record DepartmentSummary(String department, long billedMinor, long collectedMinor,
                                    long outstandingMinor, long expensesMinor, long balanceMinor,
                                    long revenueTransactions, long expenseTransactions) {}
    public record Overview(LocalDate from, LocalDate to, String currencyCode, long billedMinor,
                           long collectedMinor, long outstandingMinor, long expensesMinor,
                           long provisionalBalanceMinor, long generalExpensesMinor,
                           long pendingCostReceipts, long unclassifiedLines, long unassignedHistoricalExpenses,
                           String monthlyStatus, Long finalizedNetProfitMinor,
                           List<DepartmentSummary> departments) {}

    @GetMapping
    public Overview read(@RequestParam UUID facilityId,
                         @RequestParam @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate from,
                         @RequestParam @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate to,
                         @AuthenticationPrincipal Actor actor) {
        require(actor, "FINANCIAL_REPORT_READ");
        if (to.isBefore(from) || from.plusYears(10).isBefore(to)) throw new IllegalArgumentException("Invalid reporting period");
        var params = new MapSqlParameterSource().addValue("facility", facilityId).addValue("from", from).addValue("to", to);
        Map<String,long[]> totals = new HashMap<>();
        // Payment allocations are the sole source of collected revenue. Deposits,
        // pending cheques, waived charges and unpaid lines have no settled allocation.
        jdbc.query("""
            SELECT il.financial_department department,
                   COALESCE(sum(il.gross_minor),0) billed,
                   COALESCE(sum(il.gross_minor-il.patient_portion_minor),0) insurance,
                   count(*) tx
            FROM invoice_line il JOIN invoice i ON i.id=il.invoice_id
            WHERE i.facility_id=:facility AND i.state NOT IN ('DRAFT','VOID')
              AND (il.created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date BETWEEN :from AND :to
            GROUP BY il.financial_department
            """, params, rs -> {
            String department=rs.getString("department");
            long[] row=totals.computeIfAbsent(department==null ? "UNCLASSIFIED" : department,k -> new long[5]);
            row[0]=rs.getLong("billed"); row[2]=rs.getLong("tx");
        });
        jdbc.query("""
            SELECT il.financial_department department,
                   COALESCE(sum(pa.amount_minor-pa.refunded_minor),0) collected,
                   count(*) tx
            FROM payment_allocation pa JOIN payment p ON p.id=pa.payment_id
            JOIN invoice_line il ON il.id=pa.invoice_line_id JOIN invoice i ON i.id=il.invoice_id
            WHERE i.facility_id=:facility AND i.state<>'VOID' AND p.status='SETTLED'
              AND (p.received_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date BETWEEN :from AND :to
            GROUP BY il.financial_department
            """, params, rs -> {
            String department=rs.getString("department");
            long[] row=totals.computeIfAbsent(department==null ? "UNCLASSIFIED" : department,k -> new long[5]);
            row[1]=rs.getLong("collected"); row[3]=rs.getLong("tx");
        });
        Map<String,Long> expenseCounts=new HashMap<>();
        jdbc.query("""
            SELECT fp.department,coalesce(sum(fp.cost_minor),0) amount,count(*) tx
            FROM financial_procurement fp JOIN stock_receipt_line l ON l.id=fp.receipt_line_id
            JOIN stock_receipt r ON r.id=l.receipt_id
            WHERE r.facility_id=:facility AND (r.confirmed_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date BETWEEN :from AND :to
            GROUP BY fp.department
            """,params,rs -> {
            long[] row=totals.computeIfAbsent(rs.getString("department"),k -> new long[5]);
            row[4]+=rs.getLong("amount");
            expenseCounts.merge(rs.getString("department"),rs.getLong("tx"),Long::sum);
        });
        jdbc.query("""
            SELECT financial_department,coalesce(sum(amount_minor),0) amount,count(*) tx
            FROM expense WHERE status='APPROVED' AND facility_id=:facility AND expense_date BETWEEN :from AND :to
            GROUP BY financial_department
            """,params,rs -> {
            String department=rs.getString("financial_department");
            long[] row=totals.computeIfAbsent(department,k -> new long[5]);
            row[4]+=rs.getLong("amount"); expenseCounts.merge(department,rs.getLong("tx"),Long::sum);
        });
        long pending=jdbc.queryForObject("""
            SELECT count(*) FROM financial_procurement fp JOIN stock_receipt_line l ON l.id=fp.receipt_line_id
            JOIN stock_receipt r ON r.id=l.receipt_id WHERE r.facility_id=:facility AND fp.costing_status='PENDING_COST'
              AND (r.confirmed_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date BETWEEN :from AND :to
            """,params,Long.class);
        long unclassified=totals.getOrDefault("UNCLASSIFIED",new long[5])[2];
        long unassignedExpenses=jdbc.queryForObject("""
            SELECT count(*) FROM expense WHERE facility_id IS NULL AND status='APPROVED'
              AND expense_date BETWEEN :from AND :to
            """,params,Long.class);
        List<DepartmentSummary> departments=new ArrayList<>();
        long billed=0,collected=0,expenses=0;
        for (String department:DEPARTMENTS) {
            long[] row=totals.getOrDefault(department,new long[5]);
            long count=expenseCounts.getOrDefault(department,0L);
            departments.add(new DepartmentSummary(department,row[0],row[1],Math.max(0,row[0]-row[1]),row[4],row[1]-row[4],row[3],count));
            billed+=row[0]; collected+=row[1]; expenses+=row[4];
        }
        long[] unknown=totals.getOrDefault("UNCLASSIFIED",new long[5]);
        billed+=unknown[0]; collected+=unknown[1];
        long outstanding=jdbc.queryForObject("""
            SELECT coalesce(sum(outstanding_total_minor),0) FROM invoice
            WHERE facility_id=:facility AND state NOT IN ('DRAFT','VOID')
            """,params,Long.class);
        long general=totals.getOrDefault("GENERAL",new long[5])[4];
        expenses+=general;
        LocalDate current=LocalDate.now(ZONE).withDayOfMonth(1);
        String status=from.withDayOfMonth(1).equals(current) ? "OPEN" : "PENDING_REVIEW";
        var stored=jdbc.query("SELECT status,finalized_net_profit_minor FROM financial_month WHERE facility_id=:facility AND month_start=:month",
                new MapSqlParameterSource().addValue("facility",facilityId).addValue("month",from.withDayOfMonth(1)),
                (rs,n) -> new Object[]{rs.getString(1),rs.getObject(2,Long.class)});
        Long finalized=null;
        if (!stored.isEmpty() && !status.equals("OPEN")) {
            status=(String)stored.getFirst()[0]; finalized=(Long)stored.getFirst()[1];
        }
        return new Overview(from,to,"TZS",billed,collected,outstanding,expenses,
                collected-expenses,general,pending,unclassified,unassignedExpenses,status,finalized,departments);
    }

    private void require(Actor actor,String permission) {
        if (!authorization.hasPermission(actor,permission)) throw new AccessDeniedException("Missing permission: "+permission);
    }
}
