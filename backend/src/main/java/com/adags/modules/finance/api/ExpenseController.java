package com.adags.modules.finance.api;

import com.adags.modules.finance.application.ApproveExpenseCommand;
import com.adags.modules.finance.application.ApproveExpenseService;
import com.adags.modules.finance.application.RecordExpenseCommand;
import com.adags.modules.finance.application.RecordExpenseService;
import com.adags.modules.finance.application.VoidExpenseCommand;
import com.adags.modules.finance.application.VoidExpenseService;
import com.adags.modules.finance.application.WithdrawExpenseService;
import com.adags.modules.finance.domain.Expense;
import com.adags.modules.finance.domain.ExpenseRepository;
import com.adags.modules.finance.domain.ExpenseStatus;
import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuthorizationService;
import com.adags.shared.authz.ScopeRef;
import com.adags.shared.authz.ScopeType;
import com.adags.shared.authz.AuditRecorder;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.transaction.annotation.Transactional;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.NoSuchElementException;
import java.util.UUID;

// 18-admin.md §8: EXPENSE_CREATE (record/submit/withdraw), EXPENSE_APPROVE
// (approve/void — both already granted to ADMIN and ACCOUNTANT, V5).
@RestController
@RequestMapping("/api/finance/expenses")
public class ExpenseController {

    private final RecordExpenseService recordExpenseService;
    private final ApproveExpenseService approveExpenseService;
    private final VoidExpenseService voidExpenseService;
    private final WithdrawExpenseService withdrawExpenseService;
    private final ExpenseRepository expenseRepository;
    private final AuthorizationService authorizationService;
    private final NamedParameterJdbcTemplate jdbc;
    private final AuditRecorder audit;

    public ExpenseController(
            RecordExpenseService recordExpenseService,
            ApproveExpenseService approveExpenseService,
            VoidExpenseService voidExpenseService,
            WithdrawExpenseService withdrawExpenseService,
            ExpenseRepository expenseRepository,
            AuthorizationService authorizationService,
            NamedParameterJdbcTemplate jdbc,
            AuditRecorder audit
    ) {
        this.recordExpenseService = recordExpenseService;
        this.approveExpenseService = approveExpenseService;
        this.voidExpenseService = voidExpenseService;
        this.withdrawExpenseService = withdrawExpenseService;
        this.expenseRepository = expenseRepository;
        this.authorizationService = authorizationService;
        this.jdbc = jdbc;
        this.audit = audit;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public ExpenseResponse record(@Valid @RequestBody RecordExpenseRequest request, @AuthenticationPrincipal Actor actor) {
        if (request.facilityId() == null) throw new IllegalArgumentException("Facility is required for financial expenses");
        requirePermission(actor, "EXPENSE_CREATE", request.facilityId());
        String department = department(request.financialDepartment());
        if (request.receiptNumber() != null && !request.receiptNumber().isBlank()) {
            Long procurementMatch=jdbc.queryForObject("""
                SELECT count(*) FROM stock_receipt r JOIN financial_procurement fp
                  ON fp.receipt_line_id IN (SELECT id FROM stock_receipt_line WHERE receipt_id=r.id)
                WHERE r.facility_id=:facility AND
                  (r.receipt_number=:reference OR r.invoice_number=:reference OR r.delivery_note_number=:reference)
                """,new MapSqlParameterSource().addValue("facility",request.facilityId())
                    .addValue("reference",request.receiptNumber()),Long.class);
            if (procurementMatch != null && procurementMatch>0)
                throw new IllegalArgumentException("This stock receipt already created a procurement expense");
        }
        Expense expense = recordExpenseService.record(new RecordExpenseCommand(request.title(), request.category(),
                request.amountMinor(), request.expenseDate(), request.paymentMethod(), request.paidTo(),
                request.receiptNumber(), request.notes(), request.receiptFileKey(), request.recurring(),
                request.frequency(), actor.userId()));
        jdbc.update("UPDATE expense SET financial_department=:department, facility_id=:facility WHERE id=:id",
                new MapSqlParameterSource().addValue("department",department).addValue("facility",request.facilityId()).addValue("id",expense.id()));
        audit.record(actor.userId(), "FINANCIAL_EXPENSE_CREATED", "EXPENSE", expense.id(), null);
        return ExpenseResponse.from(expense);
    }

    @GetMapping("/{id}")
    public ExpenseResponse findById(@PathVariable UUID id, @AuthenticationPrincipal Actor actor) {
        requirePermission(actor, "EXPENSE_CREATE", expenseFacility(id));
        return expenseRepository.findById(id)
                .map(ExpenseResponse::from)
                .orElseThrow(() -> new NoSuchElementException("Expense not found: " + id));
    }

    @GetMapping
    public List<ExpenseResponse> findByStatus(@RequestParam ExpenseStatus status, @AuthenticationPrincipal Actor actor) {
        requirePermission(actor, "EXPENSE_CREATE");
        return expenseRepository.findByStatus(status).stream()
                .filter(expense -> canAccess(actor, "EXPENSE_CREATE", expenseFacility(expense.id())))
                .map(ExpenseResponse::from).toList();
    }

    @PostMapping("/{id}/submit")
    public ExpenseResponse submit(@PathVariable UUID id, @AuthenticationPrincipal Actor actor) {
        requirePermission(actor, "EXPENSE_CREATE", expenseFacility(id));
        Expense submitted = expenseRepository.submitForApproval(id);
        audit.record(actor.userId(), "FINANCIAL_EXPENSE_SUBMITTED", "EXPENSE", id, null);
        return ExpenseResponse.from(submitted);
    }

    @PostMapping("/{id}/withdraw")
    public ExpenseResponse withdraw(@PathVariable UUID id, @AuthenticationPrincipal Actor actor) {
        requirePermission(actor, "EXPENSE_CREATE", expenseFacility(id));
        return ExpenseResponse.from(withdrawExpenseService.withdraw(id));
    }

    @PostMapping("/{id}/approve")
    public ExpenseResponse approve(
            @PathVariable UUID id, @Valid @RequestBody ApproveExpenseRequest request, @AuthenticationPrincipal Actor actor
    ) {
        requirePermission(actor, "EXPENSE_APPROVE", expenseFacility(id));
        Expense approved = approveExpenseService.approve(new ApproveExpenseCommand(id, actor.userId(), request.approvalNote()));
        audit.record(actor.userId(), "FINANCIAL_EXPENSE_APPROVED", "EXPENSE", id, null);
        return ExpenseResponse.from(approved);
    }

    @PostMapping("/{id}/void")
    public ExpenseResponse voidExpense(
            @PathVariable UUID id, @Valid @RequestBody VoidExpenseRequest request, @AuthenticationPrincipal Actor actor
    ) {
        requirePermission(actor, "EXPENSE_APPROVE", expenseFacility(id));
        Expense voided = voidExpenseService.voidExpense(new VoidExpenseCommand(id, actor.userId(), request.voidReason()));
        return ExpenseResponse.from(voided);
    }

    private void requirePermission(Actor actor, String permissionCode) {
        if (!authorizationService.hasPermission(actor, permissionCode)) {
            throw new AccessDeniedException("Missing permission: " + permissionCode);
        }
    }

    private UUID expenseFacility(UUID id) {
        var rows=jdbc.query("SELECT facility_id FROM expense WHERE id=:id",
                new MapSqlParameterSource("id",id), (rs,n)->(UUID)rs.getObject(1));
        if (rows.isEmpty()) throw new NoSuchElementException("Expense not found: " + id);
        return rows.getFirst();
    }

    private boolean canAccess(Actor actor,String permissionCode,UUID facilityId) {
        ScopeRef scope=facilityId==null ? ScopeRef.global() : ScopeRef.of(ScopeType.FACILITY,facilityId);
        return authorizationService.hasPermission(actor,permissionCode,scope);
    }

    private void requirePermission(Actor actor,String permissionCode,UUID facilityId) {
        if (!canAccess(actor,permissionCode,facilityId))
            throw new AccessDeniedException("Missing facility permission: "+permissionCode);
    }

    private static String department(String value) {
        String result=value == null ? "GENERAL" : value;
        if (!java.util.Set.of("PHARMACY","LABORATORY","SURGERY_PROCEDURES","WARDS","CONSULTATION_CLINICS","GENERAL").contains(result))
            throw new IllegalArgumentException("Invalid financial department");
        return result;
    }
}
