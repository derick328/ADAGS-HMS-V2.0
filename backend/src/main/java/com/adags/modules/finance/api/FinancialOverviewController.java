package com.adags.modules.finance.api;

import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuthorizationService;
import com.adags.shared.authz.ScopeRef;
import com.adags.shared.authz.ScopeType;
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
import java.math.BigDecimal;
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

    public record Mapping(UUID serviceItemId, String department, String reason) {}
    public record CatalogueMapping(UUID serviceItemId, String code, String name, String category,
                                   String department, boolean override) {}
    public record DepartmentCorrection(String department, String reason) {}
    public record InvoiceLineMapping(UUID invoiceLineId, String invoiceNumber, String itemName,
                                     String department, long billedMinor, Instant createdAt) {}
    public record DepartmentChange(String previousDepartment,String correctedDepartment,String reason,
                                   UUID correctedBy,Instant correctedAt) {}

    @GetMapping("/invoice-lines/{id}/department-history")
    public List<DepartmentChange> departmentHistory(@PathVariable UUID id,@AuthenticationPrincipal Actor actor) {
        UUID facility=jdbc.queryForObject("SELECT i.facility_id FROM invoice_line l JOIN invoice i ON i.id=l.invoice_id WHERE l.id=:id",
            new MapSqlParameterSource("id",id),UUID.class);
        require(actor,"FINANCIAL_REPORT_READ",facility);
        return jdbc.query("""
            SELECT previous_department,corrected_department,reason,corrected_by,corrected_at
            FROM financial_department_correction WHERE invoice_line_id=:id
            ORDER BY corrected_at DESC,id DESC
            """,new MapSqlParameterSource("id",id),(rs,n)->new DepartmentChange(rs.getString(1),
                rs.getString(2),rs.getString(3),(UUID)rs.getObject(4),rs.getTimestamp(5).toInstant()));
    }

    @GetMapping("/invoice-lines")
    public List<InvoiceLineMapping> invoiceLines(@RequestParam UUID facilityId,
               @RequestParam(defaultValue="") String search,
               @RequestParam(defaultValue="false") boolean unclassified,
               @RequestParam(defaultValue="50") int limit,
               @RequestParam(defaultValue="0") int offset,
               @AuthenticationPrincipal Actor actor) {
        require(actor,"FINANCIAL_REPORT_READ",facilityId);
        if (limit<1 || limit>200 || offset<0) throw new IllegalArgumentException("Invalid invoice line filter");
        return jdbc.query("""
            SELECT l.id,i.invoice_number,s.name,l.financial_department,l.gross_minor,l.created_at
            FROM invoice_line l JOIN invoice i ON i.id=l.invoice_id
            JOIN service_item s ON s.id=l.service_item_id
            WHERE i.facility_id=:facility AND i.state NOT IN ('DRAFT','VOID')
              AND (s.name ILIKE :search OR i.invoice_number ILIKE :search)
              AND (NOT :unclassified OR l.financial_department IS NULL)
            ORDER BY l.created_at DESC,l.id LIMIT :limit OFFSET :offset
            """,new MapSqlParameterSource().addValue("facility",facilityId)
                .addValue("search","%"+search.trim()+"%").addValue("unclassified",unclassified)
                .addValue("limit",limit).addValue("offset",offset),
                (rs,n)->new InvoiceLineMapping((UUID)rs.getObject(1),rs.getString(2),rs.getString(3),
                    rs.getString(4),rs.getLong(5),rs.getTimestamp(6).toInstant()));
    }

    @GetMapping("/mappings")
    public List<CatalogueMapping> mappings(@RequestParam(defaultValue="") String search,
             @RequestParam(required=false) String department,
             @RequestParam(defaultValue="false") boolean unclassified,
             @RequestParam(defaultValue="50") int limit,
             @RequestParam(defaultValue="0") int offset,
             @AuthenticationPrincipal Actor actor) {
        require(actor,"FINANCIAL_REPORT_READ",null);
        if (limit<1 || limit>200 || offset<0 ||
            department!=null && !DEPARTMENTS.contains(department))
            throw new IllegalArgumentException("Invalid catalogue mapping filter");
        return jdbc.query("""
            SELECT s.id,s.code,s.name,s.category,financial_department_for_item(s.id) department,
                   m.service_item_id IS NOT NULL override
            FROM service_item s LEFT JOIN financial_item_mapping m ON m.service_item_id=s.id
            WHERE (s.name ILIKE :search OR s.code ILIKE :search)
              AND (CAST(:department AS text) IS NULL OR financial_department_for_item(s.id)=:department)
              AND (NOT :unclassified OR financial_department_for_item(s.id) IS NULL)
            ORDER BY s.name,s.code LIMIT :limit OFFSET :offset
            """,new MapSqlParameterSource().addValue("search","%"+search.trim()+"%")
                .addValue("department",department).addValue("unclassified",unclassified)
                .addValue("limit",limit).addValue("offset",offset),
                (rs,n)->new CatalogueMapping((UUID)rs.getObject("id"),rs.getString("code"),
                    rs.getString("name"),rs.getString("category"),rs.getString("department"),
                    rs.getBoolean("override")));
    }
    public record Procurement(UUID id, String department, String itemName, String receiptNumber,
                              String batchNumber, String supplier, double quantity, String purchaseUnit,
                              Long unitPurchaseCostMinor, Long totalCostMinor, String costingStatus,
                              Instant receivedAt, UUID recordedBy) {}
    public record CostCorrection(long unitPurchaseCostMinor, String reason) {}
    public record CostCorrectionResult(UUID procurementId, long unitPurchaseCostMinor,
                                       long totalCostMinor, String costingStatus) {}
    public record CostChange(Long previousUnitCostMinor, long correctedUnitCostMinor,
                             Long previousTotalCostMinor, long correctedTotalCostMinor,
                             String reason, UUID correctedBy, Instant correctedAt) {}

    @GetMapping("/procurement/{id}/cost-history")
    public List<CostChange> costHistory(@PathVariable UUID id,@AuthenticationPrincipal Actor actor) {
        require(actor,"FINANCIAL_REPORT_READ",procurementFacility(id));
        return jdbc.query("""
            SELECT previous_unit_cost_minor,corrected_unit_cost_minor,
                   previous_total_cost_minor,corrected_total_cost_minor,
                   reason,corrected_by,corrected_at
            FROM financial_procurement_cost_change WHERE procurement_id=:id
            ORDER BY corrected_at DESC,id DESC
            """,new MapSqlParameterSource("id",id),(rs,n)->new CostChange(
                rs.getObject(1,Long.class),rs.getLong(2),rs.getObject(3,Long.class),rs.getLong(4),
                rs.getString(5),(UUID)rs.getObject(6),rs.getTimestamp(7).toInstant()));
    }

    @PutMapping("/procurement/{id}/cost")
    @Transactional
    public CostCorrectionResult correctCost(@PathVariable UUID id, @RequestBody CostCorrection input,
                                            @AuthenticationPrincipal Actor actor) {
        require(actor,"FINANCIAL_COST_UPDATE",procurementFacility(id));
        if (input==null || input.unitPurchaseCostMinor()<0 || input.reason()==null || input.reason().trim().length()<5)
            throw new IllegalArgumentException("A nonnegative purchase cost and correction reason are required");
        var rows=jdbc.query("""
            SELECT fp.id,fp.cost_minor,l.accepted_quantity,l.unit_purchase_cost_minor,
                   r.confirmed_at,r.facility_id,
                   (SELECT c.corrected_unit_cost_minor FROM financial_procurement_cost_change c
                    WHERE c.procurement_id=fp.id ORDER BY c.corrected_at DESC,c.id DESC LIMIT 1) corrected_unit_cost_minor
            FROM financial_procurement fp JOIN stock_receipt_line l ON l.id=fp.receipt_line_id
            JOIN stock_receipt r ON r.id=l.receipt_id WHERE fp.id=:id FOR UPDATE OF fp
            """,new MapSqlParameterSource("id",id),(rs,n)->new Object[]{
                rs.getObject("cost_minor",Long.class),rs.getBigDecimal("accepted_quantity"),
                rs.getObject("unit_purchase_cost_minor",Long.class),rs.getTimestamp("confirmed_at").toInstant(),
                (UUID)rs.getObject("facility_id"),rs.getObject("corrected_unit_cost_minor",Long.class)});
        if (rows.isEmpty()) throw new NoSuchElementException("Procurement transaction not found");
        Object[] row=rows.getFirst();
        LocalDate receiptMonth=((Instant)row[3]).atZone(ZONE).toLocalDate().withDayOfMonth(1);
        Long closed=jdbc.queryForObject("""
            SELECT count(*) FROM financial_month WHERE facility_id=:facility AND month_start=:month AND status='CLOSED'
            """,new MapSqlParameterSource().addValue("facility",row[4]).addValue("month",receiptMonth),Long.class);
        if (closed!=null && closed>0) throw new IllegalStateException("Closed financial periods require a formal reopening procedure");
        long total=BigDecimal.valueOf(input.unitPurchaseCostMinor()).multiply((BigDecimal)row[1]).longValueExact();
        Long previousUnit=(Long)(row[5]==null ? row[2] : row[5]);
        if (Objects.equals(previousUnit,input.unitPurchaseCostMinor()) && Objects.equals(row[0],total))
            throw new IllegalArgumentException("Purchase cost is unchanged");
        var params=new MapSqlParameterSource().addValue("id",id).addValue("oldUnit",previousUnit)
            .addValue("newUnit",input.unitPurchaseCostMinor()).addValue("oldTotal",row[0])
            .addValue("newTotal",total).addValue("reason",input.reason().trim()).addValue("actor",actor.userId());
        jdbc.update("""
            INSERT INTO financial_procurement_cost_change
              (procurement_id,previous_unit_cost_minor,corrected_unit_cost_minor,
               previous_total_cost_minor,corrected_total_cost_minor,reason,corrected_by)
            VALUES (:id,:oldUnit,:newUnit,:oldTotal,:newTotal,:reason,:actor)
            """,params);
        jdbc.update("UPDATE financial_procurement SET cost_minor=:newTotal,costing_status='COSTED' WHERE id=:id",params);
        audit.record(actor.userId(),"FINANCIAL_PURCHASE_COST_CORRECTED","FINANCIAL_PROCUREMENT",id,null);
        return new CostCorrectionResult(id,input.unitPurchaseCostMinor(),total,"COSTED");
    }
    public record ManualExpense(UUID id, String title, String category, String department,
                                long amountMinor, LocalDate expenseDate, String paidTo, String status) {}
    public record MonthlyTrend(LocalDate month, long collectedMinor, long expensesMinor, long balanceMinor) {}
    public record RecentTransaction(String source, UUID id, String reference, String department,
                                    long amountMinor, Instant occurredAt) {}
    public record ClinicPerformance(UUID clinicalDepartmentId, String clinicName,
                                    long billedMinor, long collectedMinor, long revenueTransactions) {}
    public record FinancialTransaction(String source, UUID id, String reference, String title,
                                       String department, long amountMinor, Instant occurredAt) {}

    @GetMapping("/transactions")
    public List<FinancialTransaction> transactions(@RequestParam UUID facilityId,
                              @RequestParam @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate from,
                              @RequestParam @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate to,
                              @RequestParam(required=false) String department,
                              @RequestParam(defaultValue="50") int limit,
                              @RequestParam(defaultValue="0") int offset,
                              @AuthenticationPrincipal Actor actor) {
        require(actor,"FINANCIAL_REPORT_READ",facilityId);
        if (to.isBefore(from) || limit<1 || limit>200 || offset<0 ||
            department!=null && !DEPARTMENTS.contains(department) && !department.equals("GENERAL"))
            throw new IllegalArgumentException("Invalid financial transaction filter");
        return jdbc.query("""
            SELECT source,id,reference,title,department,amount,occurred FROM (
              SELECT fc.event_type source,fc.id,coalesce(i.invoice_number,'') reference,
                     si.name title,il.financial_department department,
                     fc.signed_amount_minor amount,fc.occurred_at occurred
              FROM financial_collection_event fc
              JOIN invoice_line il ON il.id=fc.invoice_line_id JOIN invoice i ON i.id=il.invoice_id
              JOIN service_item si ON si.id=il.service_item_id
              WHERE i.facility_id=:facility AND i.state<>'VOID'
              UNION ALL
              SELECT 'PROCUREMENT',fp.id,r.receipt_number,it.name,fp.department,
                     fp.cost_minor,r.confirmed_at
              FROM financial_procurement fp JOIN stock_receipt_line l ON l.id=fp.receipt_line_id
              JOIN stock_receipt r ON r.id=l.receipt_id JOIN item it ON it.id=l.item_id
              WHERE r.facility_id=:facility AND fp.cost_minor IS NOT NULL
              UNION ALL
              SELECT 'MANUAL_EXPENSE',e.id,coalesce(e.receipt_number,''),e.title,e.financial_department,
                     e.amount_minor,e.expense_date::timestamp AT TIME ZONE 'Africa/Dar_es_Salaam'
              FROM expense e WHERE e.facility_id=:facility AND e.status='APPROVED'
            ) t WHERE (CAST(:department AS text) IS NULL OR department=:department)
                AND (occurred AT TIME ZONE 'Africa/Dar_es_Salaam')::date BETWEEN :from AND :to
            ORDER BY occurred DESC,id LIMIT :limit OFFSET :offset
            """,new MapSqlParameterSource().addValue("facility",facilityId).addValue("from",from)
                .addValue("to",to).addValue("department",department).addValue("limit",limit).addValue("offset",offset),
                (rs,n)->new FinancialTransaction(rs.getString("source"),(UUID)rs.getObject("id"),
                    rs.getString("reference"),rs.getString("title"),rs.getString("department"),
                    rs.getLong("amount"),rs.getTimestamp("occurred").toInstant()));
    }

    @GetMapping("/clinics")
    public List<ClinicPerformance> clinics(@RequestParam UUID facilityId,
                                           @RequestParam @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate from,
                                           @RequestParam @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate to,
                                           @AuthenticationPrincipal Actor actor) {
        require(actor,"FINANCIAL_REPORT_READ",facilityId);
        if (to.isBefore(from)) throw new IllegalArgumentException("Invalid reporting period");
        return jdbc.query("""
            WITH billed AS (
              SELECT il.financial_clinic_department_id department_id,
                     coalesce(il.financial_clinic_name,'Unassigned clinic') clinic_name,
                     sum(il.gross_minor) amount,count(*) tx
              FROM invoice_line il JOIN invoice i ON i.id=il.invoice_id
              WHERE i.facility_id=:facility AND i.state NOT IN ('DRAFT','VOID')
                AND il.financial_department='CONSULTATION_CLINICS'
                AND (il.created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date BETWEEN :from AND :to
              GROUP BY 1,2
            ), collected AS (
              SELECT il.financial_clinic_department_id department_id,
                     coalesce(il.financial_clinic_name,'Unassigned clinic') clinic_name,
                     sum(fc.signed_amount_minor) amount,count(*) tx
              FROM financial_collection_event fc
              JOIN invoice_line il ON il.id=fc.invoice_line_id JOIN invoice i ON i.id=il.invoice_id
              WHERE i.facility_id=:facility AND i.state<>'VOID'
                AND il.financial_department='CONSULTATION_CLINICS'
                AND (fc.occurred_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date BETWEEN :from AND :to
              GROUP BY 1,2
            ) SELECT coalesce(b.department_id,c.department_id) department_id,
                     coalesce(b.clinic_name,c.clinic_name) clinic_name,
                     coalesce(b.amount,0) billed,coalesce(c.amount,0) collected,coalesce(c.tx,0) tx
              FROM billed b FULL OUTER JOIN collected c
                ON b.department_id IS NOT DISTINCT FROM c.department_id AND b.clinic_name=c.clinic_name
              ORDER BY collected DESC,clinic_name
            """,new MapSqlParameterSource().addValue("facility",facilityId).addValue("from",from).addValue("to",to),
                (rs,n)->new ClinicPerformance((UUID)rs.getObject("department_id"),rs.getString("clinic_name"),
                    rs.getLong("billed"),rs.getLong("collected"),rs.getLong("tx")));
    }

    @GetMapping("/trend")
    public List<MonthlyTrend> trend(@RequestParam UUID facilityId,
                                   @RequestParam @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate from,
                                   @RequestParam @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate to,
                                   @AuthenticationPrincipal Actor actor) {
        require(actor,"FINANCIAL_REPORT_READ",facilityId);
        if (to.isBefore(from) || from.plusYears(10).isBefore(to)) throw new IllegalArgumentException("Invalid reporting period");
        return jdbc.query("""
            WITH flow AS (
              SELECT date_trunc('month',fc.occurred_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date month,
                     sum(fc.signed_amount_minor) collected,0::bigint expense
              FROM financial_collection_event fc
              JOIN invoice_line il ON il.id=fc.invoice_line_id JOIN invoice i ON i.id=il.invoice_id
              WHERE i.facility_id=:facility AND i.state<>'VOID'
                AND (fc.occurred_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date BETWEEN :from AND :to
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
        require(actor,"FINANCIAL_REPORT_READ",facilityId);
        return jdbc.query("""
            SELECT source,id,reference,department,amount,occurred FROM (
              SELECT fc.event_type source,fc.id,coalesce(i.invoice_number,'') reference,
                     il.financial_department department,fc.signed_amount_minor amount,fc.occurred_at occurred
              FROM financial_collection_event fc
              JOIN invoice_line il ON il.id=fc.invoice_line_id JOIN invoice i ON i.id=il.invoice_id
              WHERE i.facility_id=:facility AND i.state<>'VOID'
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
        require(actor,"FINANCIAL_REPORT_READ",facilityId);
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
                                         @RequestParam(defaultValue="0") int offset,
                                         @RequestParam(required=false) String status,
                                         @AuthenticationPrincipal Actor actor) {
        require(actor,"FINANCIAL_REPORT_READ",facilityId);
        if (limit<1 || limit>200 || offset<0 || status!=null && !Set.of("COSTED","PENDING_COST").contains(status))
            throw new IllegalArgumentException("Invalid procurement filter");
        return jdbc.query("""
            SELECT fp.id,fp.department,i.name item_name,r.receipt_number,l.batch_number,
                   coalesce(s.name,r.source_name) supplier,l.accepted_quantity,l.purchase_unit,
                   coalesce(c.corrected_unit_cost_minor,l.unit_purchase_cost_minor) unit_purchase_cost_minor,
                   fp.cost_minor,fp.costing_status,r.confirmed_at,r.received_by
            FROM financial_procurement fp JOIN stock_receipt_line l ON l.id=fp.receipt_line_id
            JOIN stock_receipt r ON r.id=l.receipt_id JOIN item i ON i.id=l.item_id
            LEFT JOIN supplier s ON s.id=r.supplier_id
            LEFT JOIN LATERAL (SELECT corrected_unit_cost_minor FROM financial_procurement_cost_change
                 WHERE procurement_id=fp.id ORDER BY corrected_at DESC,id DESC LIMIT 1) c ON true
            WHERE r.facility_id=:facility AND (CAST(:status AS text) IS NULL OR fp.costing_status=:status)
            ORDER BY r.confirmed_at DESC,l.line_number LIMIT :limit OFFSET :offset
            """,new MapSqlParameterSource().addValue("facility",facilityId).addValue("limit",limit)
                .addValue("offset",offset).addValue("status",status),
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
        require(actor, "FINANCIAL_MAPPING_MANAGE",null);
        if (input == null || !DEPARTMENTS.contains(input.department()) ||
            input.reason()==null || input.reason().trim().length()<5)
            throw new IllegalArgumentException("Financial department and change reason are required");
        var previous=jdbc.query("""
            SELECT financial_department_for_item(id) FROM service_item WHERE id=:item FOR UPDATE
            """,new MapSqlParameterSource("item",serviceItemId),(rs,n)->rs.getString(1));
        if (previous.isEmpty()) throw new NoSuchElementException("Catalogue item not found");
        if (Objects.equals(previous.getFirst(),input.department()))
            throw new IllegalArgumentException("Financial department is unchanged");
        int changed=jdbc.update("""
            INSERT INTO financial_item_mapping(service_item_id,department,changed_by)
            SELECT id,:department,:actor FROM service_item WHERE id=:item
            ON CONFLICT(service_item_id) DO UPDATE SET department=excluded.department,
                changed_by=excluded.changed_by,changed_at=now()
            """, new MapSqlParameterSource().addValue("item",serviceItemId)
                .addValue("department",input.department()).addValue("actor",actor.userId()));
        if (changed==0) throw new NoSuchElementException("Catalogue item not found");
        jdbc.update("""
            INSERT INTO financial_mapping_change(service_item_id,previous_department,corrected_department,reason,changed_by)
            VALUES (:item,:old,:new,:reason,:actor)
            """,new MapSqlParameterSource().addValue("item",serviceItemId).addValue("old",previous.getFirst())
                .addValue("new",input.department()).addValue("reason",input.reason().trim())
                .addValue("actor",actor.userId()));
        audit.record(actor.userId(),"FINANCIAL_MAPPING_CHANGED","SERVICE_ITEM",serviceItemId,null);
        return input;
    }

    @PutMapping("/invoice-lines/{id}/department")
    @Transactional
    public void correctHistoricalDepartment(@PathVariable UUID id,
               @RequestBody DepartmentCorrection input,@AuthenticationPrincipal Actor actor) {
        UUID facility=jdbc.queryForObject("SELECT i.facility_id FROM invoice_line l JOIN invoice i ON i.id=l.invoice_id WHERE l.id=:id",
            new MapSqlParameterSource("id",id),UUID.class);
        require(actor,"FINANCIAL_MAPPING_MANAGE",facility);
        if (input==null || !DEPARTMENTS.contains(input.department()) ||
            input.reason()==null || input.reason().trim().length()<5)
            throw new IllegalArgumentException("Financial department and correction reason are required");
        var rows=jdbc.query("""
            SELECT l.financial_department,i.facility_id,l.created_at FROM invoice_line l
            JOIN invoice i ON i.id=l.invoice_id WHERE l.id=:id FOR UPDATE OF l
            """,new MapSqlParameterSource("id",id),(rs,n)->new Object[]{rs.getString(1),
                (UUID)rs.getObject(2),rs.getTimestamp(3).toInstant()});
        if (rows.isEmpty()) throw new NoSuchElementException("Invoice line not found");
        Object[] row=rows.getFirst();
        LocalDate month=((Instant)row[2]).atZone(ZONE).toLocalDate().withDayOfMonth(1);
        Long closed=jdbc.queryForObject("""
            SELECT count(*) FROM financial_month WHERE facility_id=:facility AND month_start=:month AND status='CLOSED'
            """,new MapSqlParameterSource().addValue("facility",row[1]).addValue("month",month),Long.class);
        if (closed!=null && closed>0) throw new IllegalStateException("Closed financial periods cannot be silently changed");
        if (Objects.equals(row[0],input.department())) throw new IllegalArgumentException("Department is unchanged");
        var params=new MapSqlParameterSource().addValue("id",id).addValue("old",row[0])
            .addValue("new",input.department()).addValue("reason",input.reason().trim())
            .addValue("actor",actor.userId());
        jdbc.update("""
            INSERT INTO financial_department_correction(invoice_line_id,previous_department,corrected_department,reason,corrected_by)
            VALUES (:id,:old,:new,:reason,:actor)
            """,params);
        jdbc.update("UPDATE invoice_line SET financial_department=:new WHERE id=:id",params);
        audit.record(actor.userId(),"FINANCIAL_DEPARTMENT_CORRECTED","INVOICE_LINE",id,null);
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
        require(actor, "FINANCIAL_REPORT_READ",facilityId);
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
                   COALESCE(sum(fc.signed_amount_minor),0) collected,
                   count(*) tx
            FROM financial_collection_event fc
            JOIN invoice_line il ON il.id=fc.invoice_line_id JOIN invoice i ON i.id=il.invoice_id
            WHERE i.facility_id=:facility AND i.state<>'VOID'
              AND (fc.occurred_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date BETWEEN :from AND :to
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
        if (unknown[0]!=0 || unknown[1]!=0 || unknown[3]!=0) {
            departments.add(new DepartmentSummary("UNCLASSIFIED",unknown[0],unknown[1],
                0,0,unknown[1],unknown[3],0));
        }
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

    private UUID procurementFacility(UUID id) {
        UUID facility=jdbc.queryForObject("""
            SELECT r.facility_id FROM financial_procurement p
            JOIN stock_receipt_line l ON l.id=p.receipt_line_id
            JOIN stock_receipt r ON r.id=l.receipt_id WHERE p.id=:id
            """,new MapSqlParameterSource("id",id),UUID.class);
        if (facility==null) throw new NoSuchElementException("Procurement transaction not found");
        return facility;
    }

    private void require(Actor actor,String permission,UUID facilityId) {
        ScopeRef scope=facilityId==null ? ScopeRef.global() : ScopeRef.of(ScopeType.FACILITY,facilityId);
        if (!authorization.hasPermission(actor,permission,scope))
            throw new AccessDeniedException("Missing facility permission: "+permission);
    }

}
