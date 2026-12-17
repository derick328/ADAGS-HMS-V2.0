package com.adags.modules.finance.api;

import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuditRecorder;
import com.adags.shared.authz.AuthorizationService;
import com.adags.shared.authz.ScopeRef;
import com.adags.shared.authz.ScopeType;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/finance/months")
public class FinancialMonthController {
    private static final ZoneId ZONE=ZoneId.of("Africa/Dar_es_Salaam");
    private final NamedParameterJdbcTemplate jdbc;
    private final AuthorizationService authorization;
    private final AuditRecorder audit;
    private final FinancialOverviewController overview;

    public FinancialMonthController(NamedParameterJdbcTemplate jdbc, AuthorizationService authorization,
                                    AuditRecorder audit, FinancialOverviewController overview) {
        this.jdbc=jdbc; this.authorization=authorization; this.audit=audit; this.overview=overview;
    }

    public record MonthReport(LocalDate month, long collectedRevenueMinor, long expenditureMinor,
                              long provisionalBalanceMinor, String taxStatus, Long finalizedNetProfitMinor,
                              String status, long pendingCosts, long unclassifiedRevenue,
                              long unassignedHistoricalExpenses, long pendingAdjustments,
                              long appliedRefundsMinor, String reconciliationStatus) {}
    public record ReviewRequest(UUID facilityId, String note) {}
    public record ReviewResult(UUID reviewId, MonthReport report) {}
    public record ReviewHistory(UUID id,UUID reviewedBy,java.time.Instant reviewedAt,
                                long pendingCosts,long unclassifiedRevenue,long unassignedExpenses,
                                long unresolvedAdjustments,String note) {}

    @GetMapping("/{month}/reviews")
    public List<ReviewHistory> reviewHistory(@RequestParam UUID facilityId,
                  @PathVariable @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate month,
                  @AuthenticationPrincipal Actor actor) {
        require(actor,"FINANCIAL_REPORT_READ",facilityId);
        validateMonth(month);
        return jdbc.query("""
            SELECT id,reviewed_by,reviewed_at,pending_cost_count,unclassified_revenue_count,
                   unassigned_expense_count,unresolved_adjustment_count,note
            FROM financial_month_review WHERE facility_id=:facility AND month_start=:month
            ORDER BY reviewed_at DESC,id DESC
            """,new MapSqlParameterSource().addValue("facility",facilityId).addValue("month",month),
            (rs,n)->new ReviewHistory((UUID)rs.getObject(1),(UUID)rs.getObject(2),
                rs.getTimestamp(3).toInstant(),rs.getLong(4),rs.getLong(5),rs.getLong(6),
                rs.getLong(7),rs.getString(8)));
    }

    @GetMapping
    public List<MonthReport> list(@RequestParam UUID facilityId, @RequestParam int year,
                                  @AuthenticationPrincipal Actor actor) {
        require(actor,"FINANCIAL_REPORT_READ",facilityId);
        if (year<2000 || year>LocalDate.now(ZONE).getYear()) throw new IllegalArgumentException("Invalid reporting year");
        List<MonthReport> result=new ArrayList<>();
        LocalDate current=LocalDate.now(ZONE).withDayOfMonth(1);
        for (int month=1;month<=12;month++) {
            LocalDate start=LocalDate.of(year,month,1);
            if (start.isAfter(current)) break;
            result.add(report(facilityId,start,actor));
        }
        return result;
    }

    @GetMapping("/{month}")
    public MonthReport detail(@RequestParam UUID facilityId,
                              @PathVariable @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate month,
                              @AuthenticationPrincipal Actor actor) {
        require(actor,"FINANCIAL_REPORT_READ",facilityId);
        validateMonth(month);
        return report(facilityId,month,actor);
    }

    @PostMapping("/{month}/reviews")
    @Transactional
    public ReviewResult review(@PathVariable @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate month,
                               @RequestBody ReviewRequest input,@AuthenticationPrincipal Actor actor) {
        if (input==null || input.facilityId()==null || input.note()==null || input.note().trim().length()<5)
            throw new IllegalArgumentException("Facility and review note are required");
        require(actor,"FINANCIAL_MONTH_REVIEW",input.facilityId());
        validateMonth(month);
        if (!month.isBefore(LocalDate.now(ZONE).withDayOfMonth(1)))
            throw new IllegalStateException("Only ended months can be reviewed");
        var params=new MapSqlParameterSource().addValue("facility",input.facilityId()).addValue("month",month)
            .addValue("actor",actor.userId()).addValue("note",input.note().trim());
        jdbc.update("""
            INSERT INTO financial_month(facility_id,month_start,status)
            VALUES (:facility,:month,'PENDING_REVIEW') ON CONFLICT(facility_id,month_start) DO NOTHING
            """,params);
        var states=jdbc.query("SELECT status FROM financial_month WHERE facility_id=:facility AND month_start=:month FOR UPDATE",
            params,(rs,n)->rs.getString(1));
        if (states.isEmpty() || states.getFirst().equals("CLOSED"))
            throw new IllegalStateException("Closed reporting periods cannot be reviewed without reopening");
        MonthReport report=report(input.facilityId(),month,actor);
        UUID reviewId=jdbc.queryForObject("""
            INSERT INTO financial_month_review(facility_id,month_start,reviewed_by,
                pending_cost_count,unclassified_revenue_count,unassigned_expense_count,
                unresolved_adjustment_count,note)
            VALUES (:facility,:month,:actor,:pending,:unclassified,:unassigned,:adjustments,:note)
            RETURNING id
            """,params.addValue("pending",report.pendingCosts()).addValue("unclassified",report.unclassifiedRevenue())
                .addValue("unassigned",report.unassignedHistoricalExpenses())
                .addValue("adjustments",report.pendingAdjustments()),UUID.class);
        jdbc.update("UPDATE financial_month SET reviewed_by=:actor,reviewed_at=now() WHERE facility_id=:facility AND month_start=:month",params);
        audit.record(actor.userId(),"FINANCIAL_MONTH_REVIEWED","FINANCIAL_MONTH_REVIEW",reviewId,null);
        return new ReviewResult(reviewId,report);
    }

    @PostMapping("/{month}/close")
    public void close(@PathVariable @DateTimeFormat(iso=DateTimeFormat.ISO.DATE) LocalDate month,
                      @RequestBody ReviewRequest input,@AuthenticationPrincipal Actor actor) {
        if (input==null || input.facilityId()==null) throw new IllegalArgumentException("Facility is required");
        require(actor,"FINANCIAL_MONTH_REVIEW",input.facilityId());
        validateMonth(month);
        // Tax calculation and reconciliation have no approved implementation.
        // A close endpoint exists as an explicit gate, never as a zero-tax shortcut.
        throw new IllegalStateException("Monthly closing is blocked until tax calculation and reconciliation are implemented");
    }

    private MonthReport report(UUID facilityId,LocalDate month,Actor actor) {
        LocalDate today=LocalDate.now(ZONE);
        if (month.isAfter(today.withDayOfMonth(1))) throw new IllegalArgumentException("Future financial month");
        LocalDate to=month.equals(today.withDayOfMonth(1))?today:month.plusMonths(1).minusDays(1);
        var summary=overview.read(facilityId,month,to,actor);
        var params=new MapSqlParameterSource().addValue("facility",facilityId).addValue("from",month).addValue("to",to);
        long adjustments=jdbc.queryForObject("""
            SELECT (SELECT count(*) FROM credit_note c JOIN invoice i ON i.id=c.invoice_id
                    WHERE i.facility_id=:facility AND c.status='PENDING')
                 + (SELECT count(*) FROM invoice_write_off w JOIN invoice i ON i.id=w.invoice_id
                    WHERE i.facility_id=:facility AND w.status='PENDING')
                 + (SELECT count(*) FROM refund r JOIN payment_allocation pa ON pa.id=r.payment_allocation_id
                    JOIN invoice_line il ON il.id=pa.invoice_line_id JOIN invoice i ON i.id=il.invoice_id
                    WHERE i.facility_id=:facility AND r.status='PENDING')
            """,params,Long.class);
        long refunds=jdbc.queryForObject("""
            SELECT coalesce(sum(r.amount_minor),0) FROM refund r
            JOIN payment_allocation pa ON pa.id=r.payment_allocation_id
            JOIN invoice_line il ON il.id=pa.invoice_line_id JOIN invoice i ON i.id=il.invoice_id
            WHERE i.facility_id=:facility AND r.status='APPLIED'
              AND (r.decided_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date BETWEEN :from AND :to
            """,params,Long.class);
        var stored=jdbc.query("SELECT status,tax_status,finalized_net_profit_minor FROM financial_month WHERE facility_id=:facility AND month_start=:from",
            params,(rs,n)->new Object[]{rs.getString(1),rs.getString(2),rs.getObject(3,Long.class)});
        String status=month.equals(today.withDayOfMonth(1))?"OPEN":"PENDING_REVIEW";
        String tax="PENDING_CALCULATION";
        Long finalized=null;
        if (!stored.isEmpty() && !status.equals("OPEN")) {
            status=(String)stored.getFirst()[0];tax=(String)stored.getFirst()[1];finalized=(Long)stored.getFirst()[2];
        }
        return new MonthReport(month,summary.collectedMinor(),summary.expensesMinor(),summary.provisionalBalanceMinor(),
            tax,finalized,status,summary.pendingCostReceipts(),summary.unclassifiedLines(),
            summary.unassignedHistoricalExpenses(),adjustments,refunds,"PENDING_RECONCILIATION");
    }

    private static void validateMonth(LocalDate month) {
        if (month==null || month.getDayOfMonth()!=1) throw new IllegalArgumentException("Month must be its first day");
    }
    private void require(Actor actor,String permission,UUID facilityId) {
        if (!authorization.hasPermission(actor,permission,ScopeRef.of(ScopeType.FACILITY,facilityId))) throw new AccessDeniedException("Missing permission: "+permission);
    }
}
