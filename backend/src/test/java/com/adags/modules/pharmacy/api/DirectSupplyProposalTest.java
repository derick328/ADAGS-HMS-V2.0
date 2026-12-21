package com.adags.modules.pharmacy.api;

import com.adags.modules.inventory.InventoryFacade;
import com.adags.modules.patients.PatientFacade;
import com.adags.modules.pharmacy.application.PlacePrescriptionService;
import com.adags.modules.pharmacy.application.PrescriptionDocumentStorage;
import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuditRecorder;
import com.adags.shared.authz.AuthorizationService;
import com.adags.shared.authz.ScopeRef;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class DirectSupplyProposalTest {
    private final NamedParameterJdbcTemplate jdbc = mock(NamedParameterJdbcTemplate.class);
    private final AuthorizationService auth = mock(AuthorizationService.class);
    private final InventoryFacade inventory = mock(InventoryFacade.class);
    private final PrescriptionVisitController controller = new PrescriptionVisitController(jdbc, auth,
            mock(PatientFacade.class), inventory, mock(PlacePrescriptionService.class),
            mock(PrescriptionDocumentStorage.class), mock(AuditRecorder.class));
    private final UUID facility = UUID.randomUUID();
    private final UUID item = UUID.randomUUID();
    private final Actor pharmacist = new Actor(UUID.randomUUID());
    private final Actor admin = new Actor(UUID.randomUUID());
    private final PrescriptionVisitController.DirectSupplyProposal pending =
            new PrescriptionVisitController.DirectSupplyProposal(UUID.randomUUID(), facility, item,
                    "Paracetamol", "GENERAL_SALES", true, "Common need", "PENDING",
                    pharmacist.userId(), Instant.now(), null, null, null);

    @Test
    @SuppressWarnings("unchecked")
    void pharmacistProposalDoesNotChangeApprovedList() {
        when(auth.hasPermission(eq(pharmacist), eq("PHARMACY_DIRECT_SUPPLY_PROPOSE"), any(ScopeRef.class))).thenReturn(true);
        when(inventory.regulatorySchedule(item)).thenReturn(Optional.of("GENERAL_SALES"));
        when(inventory.isDispensable(item)).thenReturn(true);
        doReturn(List.of(pending)).when(jdbc).query(anyString(), any(MapSqlParameterSource.class), any(RowMapper.class));

        controller.proposeDirectSupply(facility, item, new PrescriptionVisitController.DirectSupplyProposalRequest(true, "Common need"), pharmacist);

        verify(jdbc, never()).update(contains("pharmacy_direct_supply_allowlist"), any(MapSqlParameterSource.class));
    }

    @Test
    @SuppressWarnings("unchecked")
    void adminApprovalChangesApprovedList() {
        when(auth.hasPermission(eq(admin), eq("PHARMACY_DIRECT_SUPPLY_APPROVE"), any(ScopeRef.class))).thenReturn(true);
        when(inventory.regulatorySchedule(item)).thenReturn(Optional.of("GENERAL_SALES"));
        when(inventory.isDispensable(item)).thenReturn(true);
        doReturn(List.of(pending)).when(jdbc).query(anyString(), any(MapSqlParameterSource.class), any(RowMapper.class));

        controller.reviewDirectSupply(pending.id(), new PrescriptionVisitController.DirectSupplyProposalReviewRequest(true, "Approved"), admin);

        verify(jdbc).update(contains("INSERT INTO pharmacy_direct_supply_allowlist"), any(MapSqlParameterSource.class));
    }

    @Test
    @SuppressWarnings("unchecked")
    void adminRejectionLeavesApprovedListUntouched() {
        when(auth.hasPermission(eq(admin), eq("PHARMACY_DIRECT_SUPPLY_APPROVE"), any(ScopeRef.class))).thenReturn(true);
        doReturn(List.of(pending)).when(jdbc).query(anyString(), any(MapSqlParameterSource.class), any(RowMapper.class));

        controller.reviewDirectSupply(pending.id(), new PrescriptionVisitController.DirectSupplyProposalReviewRequest(false, "Not suitable"), admin);

        verify(jdbc, never()).update(contains("pharmacy_direct_supply_allowlist"), any(MapSqlParameterSource.class));
    }

    @Test
    @SuppressWarnings("unchecked")
    void proposerCannotApproveOwnMedicine() {
        when(auth.hasPermission(eq(pharmacist), eq("PHARMACY_DIRECT_SUPPLY_APPROVE"), any(ScopeRef.class))).thenReturn(true);
        doReturn(List.of(pending)).when(jdbc).query(anyString(), any(MapSqlParameterSource.class), any(RowMapper.class));

        assertThatThrownBy(() -> controller.reviewDirectSupply(pending.id(),
                new PrescriptionVisitController.DirectSupplyProposalReviewRequest(true, "Approved"), pharmacist))
                .isInstanceOf(org.springframework.security.access.AccessDeniedException.class);

        verify(jdbc, never()).update(anyString(), any(MapSqlParameterSource.class));
    }
}
