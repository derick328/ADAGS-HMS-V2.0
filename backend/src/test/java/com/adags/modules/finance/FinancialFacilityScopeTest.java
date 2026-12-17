package com.adags.modules.finance;

import com.adags.modules.finance.api.FinancialOverviewController;
import com.adags.modules.finance.api.FinancialExportController;
import com.adags.modules.finance.api.FinancialMonthController;
import com.adags.modules.finance.api.HistoricalReconciliationController;
import com.adags.modules.reporting.api.ReportingController;
import com.adags.modules.reporting.application.*;
import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuthorizationService;
import com.adags.shared.authz.ScopeRef;
import com.adags.shared.authz.ScopeType;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.access.AccessDeniedException;

import java.time.LocalDate;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

class FinancialFacilityScopeTest {
    private final UUID allowed=UUID.randomUUID();
    private final UUID denied=UUID.randomUUID();
    private final Actor actor=new Actor(UUID.randomUUID());
    private final LocalDate from=LocalDate.of(2024,1,1);
    private final LocalDate to=LocalDate.of(2024,1,31);

    @Test
    void reportingRequiresPermissionForRequestedFacility() {
        var authorization=mock(AuthorizationService.class);
        var revenue=mock(RevenueReportService.class);
        var controller=new ReportingController(revenue,mock(RevenueAnalyticsService.class),
                mock(ExpenseReportService.class),mock(DepartmentContributionService.class),
                mock(ClaimsReportService.class),mock(ReceivablesOverviewService.class),authorization);
        when(authorization.hasPermission(actor,"FINANCIAL_REPORT_READ",
                ScopeRef.of(ScopeType.FACILITY,allowed))).thenReturn(true);

        assertThatThrownBy(() -> controller.revenue(from,to,denied,actor))
                .isInstanceOf(AccessDeniedException.class);
        verifyNoInteractions(revenue);
        assertThatCode(() -> controller.revenue(from,to,allowed,actor)).doesNotThrowAnyException();
        verify(revenue).generate(from,to,allowed);
    }

    @Test
    void overviewRequiresPermissionForRequestedFacility() {
        var authorization=mock(AuthorizationService.class);
        var jdbc=mock(NamedParameterJdbcTemplate.class);
        var controller=new FinancialOverviewController(jdbc,authorization,mock(com.adags.shared.authz.AuditRecorder.class));
        when(authorization.hasPermission(actor,"FINANCIAL_REPORT_READ",
                ScopeRef.of(ScopeType.FACILITY,allowed))).thenReturn(true);

        assertThatThrownBy(() -> controller.read(denied,from,to,actor))
                .isInstanceOf(AccessDeniedException.class);
        verifyNoInteractions(jdbc);
    }

    @Test
    void monthlyReportAndExportRejectOtherFacility() {
        var authorization=mock(AuthorizationService.class);
        var jdbc=mock(NamedParameterJdbcTemplate.class);
        var overview=mock(FinancialOverviewController.class);
        var months=new FinancialMonthController(jdbc,authorization,
                mock(com.adags.shared.authz.AuditRecorder.class),overview);
        var exports=new FinancialExportController(jdbc,authorization,overview,months);

        assertThatThrownBy(() -> months.detail(denied,from,actor))
                .isInstanceOf(AccessDeniedException.class);
        assertThatThrownBy(() -> exports.export(denied,from,to,"PROFIT_LOSS","csv",null,actor))
                .isInstanceOf(AccessDeniedException.class);
        verifyNoInteractions(jdbc,overview);
    }

    @Test
    void reconciliationRequiresFacilityOrGlobalScope() {
        var authorization=mock(AuthorizationService.class);
        var jdbc=mock(NamedParameterJdbcTemplate.class);
        var controller=new HistoricalReconciliationController(jdbc,authorization,
                mock(com.adags.shared.authz.AuditRecorder.class));

        assertThatThrownBy(() -> controller.list(denied,"PENDING_COST",50,0,actor))
                .isInstanceOf(AccessDeniedException.class);
        assertThatThrownBy(() -> controller.list(null,"MISSING_FACILITY",50,0,actor))
                .isInstanceOf(AccessDeniedException.class);
        assertThatThrownBy(() -> controller.list(null,"PENDING_COST",50,0,actor))
                .isInstanceOf(IllegalArgumentException.class);
        verifyNoInteractions(jdbc);
    }
}
