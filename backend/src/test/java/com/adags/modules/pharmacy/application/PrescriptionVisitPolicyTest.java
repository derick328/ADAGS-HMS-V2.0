package com.adags.modules.pharmacy.application;

import com.adags.modules.billing.BillingFacade;
import com.adags.modules.clinical.ClinicalFacade;
import com.adags.modules.encounters.EncounterFacade;
import com.adags.modules.inpatient.InpatientFacade;
import com.adags.modules.inventory.InventoryFacade;
import com.adags.modules.pharmacy.domain.PrescriptionLineRepository;
import com.adags.modules.pharmacy.domain.PrescriptionOrderRepository;
import com.adags.modules.pharmacy.domain.PrescriptionSource;
import com.adags.modules.pharmacy.infrastructure.MedicinePackBatchReadModel;
import com.adags.shared.kernel.ItemSummary;
import com.adags.shared.events.DomainEventPublisher;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class PrescriptionVisitPolicyTest {
    private final InventoryFacade inventory = mock(InventoryFacade.class);
    private final BillingFacade billing = mock(BillingFacade.class);
    private final NamedParameterJdbcTemplate jdbc = mock(NamedParameterJdbcTemplate.class);
    private final PlacePrescriptionService service = new PlacePrescriptionService(
            mock(PrescriptionOrderRepository.class), mock(PrescriptionLineRepository.class),
            mock(EncounterFacade.class), inventory, billing, mock(InpatientFacade.class),
            mock(ClinicalFacade.class), mock(DomainEventPublisher.class), jdbc,
            mock(MedicinePackBatchReadModel.class), mock(com.adags.shared.catalogue.DosageFormCatalogue.class));
    private final UUID itemId = UUID.randomUUID();
    private final UUID facilityId = UUID.randomUUID();

    private PlacePrescriptionCommand command() {
        return new PlacePrescriptionCommand(null, itemId, 3, "One tablet daily for three days",
                false, UUID.randomUUID(), "Oral", 1d, "TABLET",
                com.adags.modules.pharmacy.domain.PrescriptionFrequency.OD, 3, 3d, "TABLET");
    }

    @Test
    void blocksProvisionalPatientWithoutDemographicsBeforeBilling() {
        when(jdbc.queryForObject(any(String.class), any(MapSqlParameterSource.class), any(Class.class))).thenReturn(0);

        assertThatThrownBy(() -> service.placeVisitOrder(command(), UUID.randomUUID(), UUID.randomUUID(), facilityId,
                PrescriptionSource.EXTERNAL_DOCUMENT, "UNKNOWN"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("age and gender");
        verifyNoInteractions(billing);
    }

    @Test
    void rejectsPrescriptionOnlyMedicineBeforeCharging() {
        when(inventory.regulatorySchedule(itemId)).thenReturn(Optional.of("PRESCRIPTION_ONLY"));

        assertThatThrownBy(() -> service.placeVisitOrder(command(), UUID.randomUUID(), UUID.randomUUID(), facilityId,
                PrescriptionSource.DIRECT_SUPPLY, "UNKNOWN"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("requires a prescriber");
        verifyNoInteractions(billing, jdbc);
    }

    @Test
    void rejectsUnapprovedPharmacyOnlyMedicineBeforeCharging() {
        when(inventory.regulatorySchedule(itemId)).thenReturn(Optional.of("PHARMACY_ONLY_OTC"));
        when(jdbc.queryForObject(any(String.class), any(MapSqlParameterSource.class), any(Class.class))).thenReturn(0);

        assertThatThrownBy(() -> service.placeVisitOrder(command(), UUID.randomUUID(), UUID.randomUUID(), facilityId,
                PrescriptionSource.DIRECT_SUPPLY, "UNKNOWN"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("not approved");
        verifyNoInteractions(billing);
    }

    @Test
    void requiresPregnancyAnswerForEachEligibleDirectSupplyOrder() {
        when(inventory.regulatorySchedule(itemId)).thenReturn(Optional.of("PHARMACY_ONLY_OTC"));
        when(jdbc.queryForObject(any(String.class), any(MapSqlParameterSource.class),
                org.mockito.ArgumentMatchers.eq(Integer.class))).thenReturn(1);
        when(jdbc.queryForObject(any(String.class), any(MapSqlParameterSource.class),
                org.mockito.ArgumentMatchers.eq(Boolean.class))).thenReturn(true);
        when(inventory.findItemSummary(itemId)).thenReturn(Optional.of(
                new ItemSummary(itemId, "MED-1", "Medicine", "TABLET", null, "Tablet", true, true, false)));
        when(inventory.conversionFactor(itemId, "TABLET")).thenReturn(1.0);

        assertThatThrownBy(() -> service.placeVisitOrder(command(), UUID.randomUUID(), UUID.randomUUID(), facilityId,
                PrescriptionSource.DIRECT_SUPPLY, null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Choose pregnancy status");
        verifyNoInteractions(billing);
    }
}
