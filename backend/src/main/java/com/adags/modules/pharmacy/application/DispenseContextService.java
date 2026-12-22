package com.adags.modules.pharmacy.application;

import com.adags.modules.clinical.ClinicalFacade;
import com.adags.modules.inventory.InventoryFacade;
import com.adags.modules.pharmacy.domain.BatchAllocation;
import com.adags.modules.pharmacy.domain.FefoAllocator;
import com.adags.modules.pharmacy.domain.InsufficientBatchStockException;
import com.adags.modules.pharmacy.domain.PrescriptionLine;
import com.adags.modules.pharmacy.domain.PrescriptionLineRepository;
import com.adags.modules.pharmacy.domain.PrescriptionOrder;
import com.adags.modules.pharmacy.domain.PrescriptionOrderRepository;
import com.adags.modules.pharmacy.infrastructure.MedicinePackBatchReadModel;
import com.adags.shared.kernel.AllergySummary;
import com.adags.shared.kernel.BatchAvailability;
import com.adags.shared.kernel.ItemSummary;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.NoSuchElementException;
import java.util.UUID;

// 12-pharmacist.md §5.2. Read-only — no gate check here, the gate is only
// ever evaluated at the actual dispense (build brief item 1: "queue
// membership is not the control"), so this view must never be mistaken
// for one.
@Service
public class DispenseContextService {

    private final PrescriptionLineRepository prescriptionLineRepository;
    private final PrescriptionOrderRepository prescriptionOrderRepository;
    private final InventoryFacade inventoryFacade;
    private final ClinicalFacade clinicalFacade;
    private final MedicinePackBatchReadModel packBatches;

    public DispenseContextService(
            PrescriptionLineRepository prescriptionLineRepository,
            PrescriptionOrderRepository prescriptionOrderRepository,
            InventoryFacade inventoryFacade,
            ClinicalFacade clinicalFacade,
            MedicinePackBatchReadModel packBatches
    ) {
        this.prescriptionLineRepository = prescriptionLineRepository;
        this.prescriptionOrderRepository = prescriptionOrderRepository;
        this.inventoryFacade = inventoryFacade;
        this.clinicalFacade = clinicalFacade;
        this.packBatches = packBatches;
    }

    public DispenseContext build(UUID prescriptionLineId) {
        PrescriptionLine line = prescriptionLineRepository.findById(prescriptionLineId)
                .orElseThrow(() -> new NoSuchElementException("Prescription line not found: " + prescriptionLineId));
        PrescriptionOrder order = prescriptionOrderRepository.findById(line.prescriptionOrderId())
                .orElseThrow(() -> new NoSuchElementException("Prescription order not found: " + line.prescriptionOrderId()));

        ItemSummary item = inventoryFacade.findItemSummary(line.itemId())
                .orElseThrow(() -> new NoSuchElementException("Item not found: " + line.itemId()));

        // root CLAUDE.md "Safety": every allergy record, every
        // confirmation status — never filtered, never collapsed.
        List<AllergySummary> allergies = clinicalFacade.findAllergies(order.patientId());

        List<BatchAvailability> availableBatches = inventoryFacade.findFefoBatches(line.itemId(), order.facilityId());
        var unitSnapshot = prescriptionLineRepository.findUnitSnapshot(line.id())
                .orElse(new com.adags.modules.pharmacy.domain.PrescriptionUnitSnapshot(
                        line.id(), line.quantityPrescribed(), item.unit(), 1, item.unit()));
        var supply = prescriptionLineRepository.findSupplyTerms(line.id())
                .orElse(new PrescriptionLineRepository.SupplyTerms(line.quantityPrescribed(), "PILL", null));
        if ("PACK".equals(supply.mode()))
            availableBatches = packBatches.eligible(availableBatches, supply.packagingId());

        List<BatchAllocation> fefoSuggestion = List.of();
        if (line.remaining() > 0) {
            try {
                fefoSuggestion = "PACK".equals(supply.mode())
                        ? packBatches.allocateFullPacks(line.itemId(), availableBatches,
                                line.remaining(), unitSnapshot.conversionFactor(), supply.packagingId())
                        : FefoAllocator.allocate(line.itemId(), availableBatches, line.remaining());
            } catch (InsufficientBatchStockException notEnoughStock) {
                // Best-effort display — the pharmacist still needs to see
                // the patient's allergies and what stock does exist even
                // when it can't fully cover the remaining quantity; the
                // actual dispense attempt is what enforces sufficiency.
                fefoSuggestion = List.of();
            }
        }

        // §5.2: "patient weight, for paediatric verification" — resolved
        // from the order's own encounter, same as allergies are resolved
        // from the order's own patient.
        Double weightKg = order.encounterId() == null ? null
                : clinicalFacade.findLatestWeightKg(order.encounterId()).orElse(null);

        return new DispenseContext(line, item, allergies, availableBatches, fefoSuggestion,
                weightKg, unitSnapshot, supply.treatmentQuantity(), supply.mode());
    }
}
