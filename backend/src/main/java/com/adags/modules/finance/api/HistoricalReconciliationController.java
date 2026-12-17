package com.adags.modules.finance.api;

import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuditRecorder;
import com.adags.shared.authz.AuthorizationService;
import com.adags.shared.authz.ScopeRef;
import com.adags.shared.authz.ScopeType;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.Set;
import java.util.UUID;

@RestController
@RequestMapping("/api/finance/reconciliation")
public class HistoricalReconciliationController {
    private static final ZoneId ZONE=ZoneId.of("Africa/Dar_es_Salaam");
    private static final Set<String> DEPARTMENTS=Set.of("PHARMACY","LABORATORY","SURGERY_PROCEDURES",
            "WARDS","CONSULTATION_CLINICS","GENERAL");
    private final NamedParameterJdbcTemplate jdbc;
    private final AuthorizationService authorization;
    private final AuditRecorder audit;

    public HistoricalReconciliationController(NamedParameterJdbcTemplate jdbc,
            AuthorizationService authorization,AuditRecorder audit) {
        this.jdbc=jdbc;this.authorization=authorization;this.audit=audit;
    }

    public record Issue(String kind,UUID id,UUID relatedId,UUID facilityId,String reference,String description,
                        String department,Long amountMinor,LocalDate financialDate) {}
    public record ExpenseCorrection(UUID facilityId,String department,String reason) {}
    public record ReviewRequest(String decision,String reason) {}
    public record Change(UUID id,UUID expenseId,UUID previousFacilityId,UUID correctedFacilityId,
                         String previousDepartment,String correctedDepartment,String reason,UUID correctedBy,Instant correctedAt) {}
    public record DiscrepancyReview(String decision,String reason,UUID reviewedBy,Instant reviewedAt) {}

    @GetMapping("/discrepancies/{expenseId}/{receiptId}/review")
    public List<DiscrepancyReview> discrepancyHistory(@PathVariable UUID expenseId,
            @PathVariable UUID receiptId,@AuthenticationPrincipal Actor actor) {
        require(actor,"FINANCIAL_REPORT_READ",expenseFacility(expenseId));
        return jdbc.query("""
            SELECT decision,reason,reviewed_by,reviewed_at FROM financial_discrepancy_review
            WHERE expense_id=:expense AND receipt_id=:receipt ORDER BY reviewed_at DESC
            """,new MapSqlParameterSource().addValue("expense",expenseId).addValue("receipt",receiptId),
            (rs,n)->new DiscrepancyReview(rs.getString(1),rs.getString(2),
                (UUID)rs.getObject(3),rs.getTimestamp(4).toInstant()));
    }

    @GetMapping("/counts")
    public java.util.Map<String,Long> counts(@RequestParam UUID facilityId,@AuthenticationPrincipal Actor actor) {
        require(actor,"FINANCIAL_REPORT_READ",facilityId);
        var params=new MapSqlParameterSource("facility",facilityId);
        Long department=jdbc.queryForObject("""
            SELECT count(*) FROM expense e WHERE e.facility_id=:facility AND e.status='APPROVED'
              AND NOT EXISTS (SELECT 1 FROM financial_expense_correction c WHERE c.expense_id=e.id)
              AND (e.financial_department IS NULL OR
                   (e.financial_department='GENERAL' AND e.created_at <
                    (SELECT installed_on FROM flyway_schema_history WHERE version='134' LIMIT 1)))
            """,params,Long.class);
        Long lines=jdbc.queryForObject("""
            SELECT count(*) FROM invoice_line l JOIN invoice i ON i.id=l.invoice_id
            WHERE i.facility_id=:facility AND i.state NOT IN ('DRAFT','VOID') AND l.financial_department IS NULL
            """,params,Long.class);
        Long costs=jdbc.queryForObject("""
            SELECT count(*) FROM financial_procurement p JOIN stock_receipt_line l ON l.id=p.receipt_line_id
            JOIN stock_receipt r ON r.id=l.receipt_id
            WHERE r.facility_id=:facility AND p.costing_status='PENDING_COST'
            """,params,Long.class);
        Long discrepancies=jdbc.queryForObject("""
            SELECT count(*) FROM expense e JOIN stock_receipt r ON r.facility_id=e.facility_id
              AND (e.receipt_number=r.receipt_number OR e.receipt_number=r.invoice_number
                   OR e.receipt_number=r.delivery_note_number)
            WHERE e.facility_id=:facility AND e.status='APPROVED' AND e.receipt_number IS NOT NULL
              AND EXISTS (SELECT 1 FROM financial_procurement p JOIN stock_receipt_line l
                          ON l.id=p.receipt_line_id WHERE l.receipt_id=r.id)
              AND NOT EXISTS (SELECT 1 FROM financial_discrepancy_review v
                              WHERE v.expense_id=e.id AND v.receipt_id=r.id AND v.decision='FALSE_POSITIVE')
            """,params,Long.class);
        java.util.Map<String,Long> result=new java.util.LinkedHashMap<>();
        result.put("DEPARTMENT_REVIEW",department);result.put("UNCLASSIFIED_LINE",lines);
        result.put("PENDING_COST",costs);result.put("DISCREPANCY",discrepancies);
        if (authorization.hasPermission(actor,"FINANCIAL_REPORT_READ",ScopeRef.global()))
            result.put("MISSING_FACILITY",jdbc.queryForObject(
                "SELECT count(*) FROM expense WHERE facility_id IS NULL AND status<>'VOID'",
                new MapSqlParameterSource(),Long.class));
        return result;
    }

    @GetMapping
    public List<Issue> list(@RequestParam(required=false) UUID facilityId,
            @RequestParam String kind,@RequestParam(defaultValue="50") int limit,
            @RequestParam(defaultValue="0") int offset,@AuthenticationPrincipal Actor actor) {
        if (limit<1 || limit>200 || offset<0 || !Set.of("MISSING_FACILITY","DEPARTMENT_REVIEW",
                "UNCLASSIFIED_LINE","PENDING_COST","DISCREPANCY").contains(kind))
            throw new IllegalArgumentException("Invalid reconciliation filter");
        if (kind.equals("MISSING_FACILITY")) {
            require(actor,"FINANCIAL_REPORT_READ",null);
            if (facilityId!=null) throw new IllegalArgumentException("Missing-facility records have no facility filter");
            return jdbc.query("""
                SELECT e.id,e.title,e.financial_department,e.amount_minor,e.expense_date
                FROM expense e WHERE e.facility_id IS NULL AND e.status<>'VOID'
                ORDER BY e.expense_date DESC,e.id LIMIT :limit OFFSET :offset
                """,page(limit,offset),(rs,n)->new Issue(kind,(UUID)rs.getObject(1),null,null,
                    null,rs.getString(2),rs.getString(3),rs.getLong(4),rs.getDate(5).toLocalDate()));
        }
        if (facilityId==null) throw new IllegalArgumentException("Facility is required");
        require(actor,"FINANCIAL_REPORT_READ",facilityId);
        var params=page(limit,offset).addValue("facility",facilityId);
        return switch(kind) {
            case "DEPARTMENT_REVIEW" -> jdbc.query("""
                SELECT e.id,e.title,e.financial_department,e.amount_minor,e.expense_date
                FROM expense e WHERE e.facility_id=:facility AND e.status='APPROVED'
                  AND NOT EXISTS (SELECT 1 FROM financial_expense_correction c WHERE c.expense_id=e.id)
                  AND (e.financial_department IS NULL OR
                       (e.financial_department='GENERAL' AND e.created_at <
                        (SELECT installed_on FROM flyway_schema_history WHERE version='134' LIMIT 1)))
                ORDER BY e.expense_date DESC,e.id LIMIT :limit OFFSET :offset
                """,params,(rs,n)->new Issue(kind,(UUID)rs.getObject(1),null,facilityId,null,
                    rs.getString(2),rs.getString(3),rs.getLong(4),rs.getDate(5).toLocalDate()));
            case "UNCLASSIFIED_LINE" -> jdbc.query("""
                SELECT l.id,i.invoice_number,s.name,l.gross_minor,(l.created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date
                FROM invoice_line l JOIN invoice i ON i.id=l.invoice_id
                JOIN service_item s ON s.id=l.service_item_id
                WHERE i.facility_id=:facility AND i.state NOT IN ('DRAFT','VOID')
                  AND l.financial_department IS NULL
                ORDER BY l.created_at DESC,l.id LIMIT :limit OFFSET :offset
                """,params,(rs,n)->new Issue(kind,(UUID)rs.getObject(1),null,facilityId,
                    rs.getString(2),rs.getString(3),null,rs.getLong(4),rs.getDate(5).toLocalDate()));
            case "PENDING_COST" -> jdbc.query("""
                SELECT p.id,r.receipt_number,i.name,p.department,
                       (r.confirmed_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date
                FROM financial_procurement p JOIN stock_receipt_line l ON l.id=p.receipt_line_id
                JOIN stock_receipt r ON r.id=l.receipt_id JOIN item i ON i.id=l.item_id
                WHERE r.facility_id=:facility AND p.costing_status='PENDING_COST'
                ORDER BY r.confirmed_at DESC,p.id LIMIT :limit OFFSET :offset
                """,params,(rs,n)->new Issue(kind,(UUID)rs.getObject(1),null,facilityId,
                    rs.getString(2),rs.getString(3),rs.getString(4),null,rs.getDate(5).toLocalDate()));
            case "DISCREPANCY" -> jdbc.query("""
                SELECT e.id,r.id,e.receipt_number,e.title,e.financial_department,e.amount_minor,e.expense_date
                FROM expense e JOIN stock_receipt r ON r.facility_id=e.facility_id
                  AND (e.receipt_number=r.receipt_number OR e.receipt_number=r.invoice_number
                       OR e.receipt_number=r.delivery_note_number)
                WHERE e.facility_id=:facility AND e.status='APPROVED' AND e.receipt_number IS NOT NULL
                  AND EXISTS (SELECT 1 FROM financial_procurement p JOIN stock_receipt_line l
                              ON l.id=p.receipt_line_id WHERE l.receipt_id=r.id)
                  AND NOT EXISTS (SELECT 1 FROM financial_discrepancy_review v
                                  WHERE v.expense_id=e.id AND v.receipt_id=r.id AND v.decision='FALSE_POSITIVE')
                ORDER BY e.expense_date DESC,e.id LIMIT :limit OFFSET :offset
                """,params,(rs,n)->new Issue(kind,(UUID)rs.getObject(1),(UUID)rs.getObject(2),facilityId,
                    rs.getString(3),rs.getString(4),rs.getString(5),rs.getLong(6),rs.getDate(7).toLocalDate()));
            default -> throw new IllegalArgumentException("Invalid reconciliation filter");
        };
    }

    @GetMapping("/expenses/{id}/history")
    public List<Change> history(@PathVariable UUID id,@AuthenticationPrincipal Actor actor) {
        require(actor,"FINANCIAL_REPORT_READ",expenseFacility(id));
        return jdbc.query("""
            SELECT id,expense_id,previous_facility_id,corrected_facility_id,
                   previous_department,corrected_department,reason,corrected_by,corrected_at
            FROM financial_expense_correction WHERE expense_id=:id ORDER BY corrected_at DESC,id DESC
            """,new MapSqlParameterSource("id",id),(rs,n)->new Change((UUID)rs.getObject(1),
                (UUID)rs.getObject(2),(UUID)rs.getObject(3),(UUID)rs.getObject(4),rs.getString(5),
                rs.getString(6),rs.getString(7),(UUID)rs.getObject(8),rs.getTimestamp(9).toInstant()));
    }

    @PutMapping("/expenses/{id}")
    @Transactional
    public Change correctExpense(@PathVariable UUID id,@RequestBody ExpenseCorrection input,
            @AuthenticationPrincipal Actor actor) {
        if (input==null || input.facilityId()==null || !DEPARTMENTS.contains(input.department()) ||
                input.reason()==null || input.reason().trim().length()<5)
            throw new IllegalArgumentException("Facility, financial department and reason are required");
        var rows=jdbc.query("""
            SELECT facility_id,financial_department,expense_date FROM expense WHERE id=:id FOR UPDATE
            """,new MapSqlParameterSource("id",id),(rs,n)->new Object[]{rs.getObject(1),rs.getString(2),
                rs.getDate(3).toLocalDate()});
        if (rows.isEmpty()) throw new NoSuchElementException("Expense not found");
        var row=rows.getFirst();
        UUID oldFacility=(UUID)row[0];
        require(actor,"FINANCIAL_MAPPING_MANAGE",oldFacility);
        require(actor,"FINANCIAL_MAPPING_MANAGE",input.facilityId());
        LocalDate month=((LocalDate)row[2]).withDayOfMonth(1);
        if (isClosed(oldFacility,month) || isClosed(input.facilityId(),month))
            throw new IllegalStateException("Closed financial periods cannot be corrected");
        // An unchanged GENERAL value can be explicitly verified from a source document.
        // The review history distinguishes that decision from V134's default assignment.
        var params=new MapSqlParameterSource().addValue("id",id).addValue("oldFacility",oldFacility)
            .addValue("newFacility",input.facilityId()).addValue("oldDepartment",row[1])
            .addValue("newDepartment",input.department()).addValue("reason",input.reason().trim())
            .addValue("actor",actor.userId());
        UUID changeId=jdbc.queryForObject("""
            INSERT INTO financial_expense_correction(expense_id,previous_facility_id,corrected_facility_id,
                previous_department,corrected_department,reason,corrected_by)
            VALUES (:id,:oldFacility,:newFacility,:oldDepartment,:newDepartment,:reason,:actor) RETURNING id
            """,params,UUID.class);
        jdbc.update("UPDATE expense SET facility_id=:newFacility,financial_department=:newDepartment WHERE id=:id",params);
        audit.record(actor.userId(),"FINANCIAL_EXPENSE_CORRECTED","EXPENSE",id,null);
        Instant recordedAt=jdbc.queryForObject("SELECT corrected_at FROM financial_expense_correction WHERE id=:id",
                new MapSqlParameterSource("id",changeId),(rs,n)->rs.getTimestamp(1).toInstant());
        return new Change(changeId,id,oldFacility,input.facilityId(),(String)row[1],
                input.department(),input.reason().trim(),actor.userId(),recordedAt);
    }

    @PostMapping("/discrepancies/{expenseId}/{receiptId}/review")
    @Transactional
    public void reviewDiscrepancy(@PathVariable UUID expenseId,@PathVariable UUID receiptId,
            @RequestBody ReviewRequest input,@AuthenticationPrincipal Actor actor) {
        if (input==null || !Set.of("FALSE_POSITIVE","CONFIRMED_DUPLICATE").contains(input.decision()) ||
                input.reason()==null || input.reason().trim().length()<5)
            throw new IllegalArgumentException("Review decision and reason are required");
        UUID facility=expenseFacility(expenseId);
        require(actor,"FINANCIAL_MAPPING_MANAGE",facility);
        int changed=jdbc.update("""
            INSERT INTO financial_discrepancy_review(facility_id,expense_id,receipt_id,decision,reason,reviewed_by)
            SELECT e.facility_id,e.id,r.id,:decision,:reason,:actor FROM expense e JOIN stock_receipt r
              ON r.facility_id=e.facility_id AND
                 (e.receipt_number=r.receipt_number OR e.receipt_number=r.invoice_number
                  OR e.receipt_number=r.delivery_note_number)
            WHERE e.id=:expense AND r.id=:receipt AND e.status='APPROVED'
              AND EXISTS (SELECT 1 FROM financial_procurement p JOIN stock_receipt_line l
                          ON l.id=p.receipt_line_id WHERE l.receipt_id=r.id)
            ON CONFLICT (expense_id,receipt_id) DO NOTHING
            """,new MapSqlParameterSource().addValue("expense",expenseId).addValue("receipt",receiptId)
                .addValue("decision",input.decision()).addValue("reason",input.reason().trim()).addValue("actor",actor.userId()));
        if (changed!=1) throw new IllegalArgumentException("Discrepancy not found or already reviewed");
        audit.record(actor.userId(),"FINANCIAL_DISCREPANCY_REVIEWED","EXPENSE",expenseId,null);
    }

    private MapSqlParameterSource page(int limit,int offset) {
        return new MapSqlParameterSource().addValue("limit",limit).addValue("offset",offset);
    }
    private UUID expenseFacility(UUID id) {
        var rows=jdbc.query("SELECT facility_id FROM expense WHERE id=:id",new MapSqlParameterSource("id",id),
            (rs,n)->(UUID)rs.getObject(1));
        if (rows.isEmpty()) throw new NoSuchElementException("Expense not found");
        return rows.getFirst();
    }
    private boolean isClosed(UUID facility,LocalDate month) {
        if (facility==null) return false;
        Long count=jdbc.queryForObject("""
            SELECT count(*) FROM financial_month WHERE facility_id=:facility AND month_start=:month AND status='CLOSED'
            """,new MapSqlParameterSource().addValue("facility",facility).addValue("month",month),Long.class);
        return count!=null && count>0;
    }
    private void require(Actor actor,String permission,UUID facility) {
        ScopeRef scope=facility==null?ScopeRef.global():ScopeRef.of(ScopeType.FACILITY,facility);
        if (!authorization.hasPermission(actor,permission,scope))
            throw new AccessDeniedException("Missing financial facility permission: "+permission);
    }
}
