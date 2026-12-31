package com.adags.modules.pharmacy.application;

import com.adags.modules.billing.BillingFacade;
import com.adags.modules.clinical.ClinicalFacade;
import com.adags.modules.encounters.EncounterFacade;
import com.adags.modules.inpatient.InpatientFacade;
import com.adags.modules.inventory.InventoryFacade;
import com.adags.modules.pharmacy.domain.ItemNotDispensableException;
import com.adags.modules.pharmacy.domain.FefoAllocator;
import com.adags.modules.pharmacy.infrastructure.MedicinePackBatchReadModel;
import com.adags.modules.pharmacy.domain.PrescriptionLine;
import com.adags.modules.pharmacy.domain.PrescriptionLineRepository;
import com.adags.modules.pharmacy.domain.PrescriptionUnitSnapshot;
import com.adags.modules.pharmacy.domain.PrescriptionOrder;
import com.adags.modules.pharmacy.domain.PrescriptionOrderRepository;
import com.adags.modules.pharmacy.domain.PrescriptionSource;
import com.adags.shared.kernel.DosageForm;
import com.adags.shared.catalogue.DosageFormCatalogue;
import com.adags.modules.pharmacy.domain.PrescriptionFrequency;
import com.adags.shared.events.DomainEventPublisher;
import com.adags.shared.kernel.EncounterContext;
import com.adags.shared.kernel.ItemSummary;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;

import java.util.Map;
import java.util.NoSuchElementException;
import java.util.UUID;

// Every medicine order posts its charge in the same transaction. Encounter
// prescriptions require an attended consultation at the API boundary;
// prescription-only visits use either a signed outside-document order or
// a pharmacist-authorized item from the facility's non-prescription list.
//
// 14-controlled-medicines-tanzania.md §3: "POST /prescriptions Rejected
// server-side even when a valid item_id is submitted directly" — checked
// here via InventoryFacade.isDispensable, live, before anything is posted.
@Service
public class PlacePrescriptionService {

    private static final String PRESCRIPTION_ISSUED_EVENT = "PrescriptionIssued";

    private final PrescriptionOrderRepository prescriptionOrderRepository;
    private final PrescriptionLineRepository prescriptionLineRepository;
    private final EncounterFacade encounterFacade;
    private final InventoryFacade inventoryFacade;
    private final BillingFacade billingFacade;
    private final InpatientFacade inpatientFacade;
    private final ClinicalFacade clinicalFacade;
    private final DomainEventPublisher eventPublisher;
    private final NamedParameterJdbcTemplate jdbc;
    private final MedicinePackBatchReadModel packBatches;
    private final DosageFormCatalogue dosageForms;

    public PlacePrescriptionService(
            PrescriptionOrderRepository prescriptionOrderRepository,
            PrescriptionLineRepository prescriptionLineRepository,
            EncounterFacade encounterFacade,
            InventoryFacade inventoryFacade,
            BillingFacade billingFacade,
            InpatientFacade inpatientFacade,
            ClinicalFacade clinicalFacade,
            DomainEventPublisher eventPublisher,
            NamedParameterJdbcTemplate jdbc,
            MedicinePackBatchReadModel packBatches,
            DosageFormCatalogue dosageForms
    ) {
        this.prescriptionOrderRepository = prescriptionOrderRepository;
        this.prescriptionLineRepository = prescriptionLineRepository;
        this.encounterFacade = encounterFacade;
        this.inventoryFacade = inventoryFacade;
        this.billingFacade = billingFacade;
        this.inpatientFacade = inpatientFacade;
        this.clinicalFacade = clinicalFacade;
        this.eventPublisher = eventPublisher;
        this.jdbc = jdbc;
        this.packBatches = packBatches;
        this.dosageForms = dosageForms;
    }

    @Transactional
    public PrescriptionLine placeOrder(PlacePrescriptionCommand command) {
        EncounterContext context = encounterFacade.findContext(command.encounterId())
                .orElseThrow(() -> new NoSuchElementException("Encounter not found: " + command.encounterId()));
        return place(command, context.patientId(), context.facilityId(), context.payerType(),
                null, PrescriptionSource.ENCOUNTER, null);
    }

    @Transactional
    public PrescriptionLine placeVisitOrder(PlacePrescriptionCommand command, UUID visitId,
                                            UUID patientId, UUID facilityId, PrescriptionSource source,
                                            String pregnancyStatus) {
        if (source == PrescriptionSource.ENCOUNTER) throw new IllegalArgumentException("Visit source required.");
        if (source == PrescriptionSource.DIRECT_SUPPLY) {
            String schedule = inventoryFacade.regulatorySchedule(command.itemId()).orElse("UNCLASSIFIED");
            if (!java.util.Set.of("PHARMACY_ONLY_BTC", "PHARMACY_ONLY_OTC", "GENERAL_SALES").contains(schedule))
                throw new IllegalArgumentException("This medicine requires a prescriber or is not classified for direct supply.");
            Integer allowed = jdbc.queryForObject("""
                    SELECT count(*) FROM pharmacy_direct_supply_allowlist
                    WHERE facility_id=:facility AND item_id=:item AND enabled
                    """, new MapSqlParameterSource().addValue("facility", facilityId)
                    .addValue("item", command.itemId()), Integer.class);
            if (allowed == null || allowed == 0) throw new IllegalArgumentException("Medicine is not approved for direct supply at this facility.");
        }
        Integer demographicsReady = jdbc.queryForObject("""
                SELECT count(*) FROM patient WHERE id=:patient AND date_of_birth IS NOT NULL AND gender IS NOT NULL
                """, new MapSqlParameterSource("patient", patientId), Integer.class);
        if (demographicsReady == null || demographicsReady == 0)
            throw new IllegalArgumentException("Reception must record age and gender before a medicine order.");
        return place(command, patientId, facilityId, com.adags.shared.kernel.PayerType.CASH,
                visitId, source, pregnancyStatus);
    }

    private PrescriptionLine place(PlacePrescriptionCommand command, UUID patientId, UUID facilityId,
                                   com.adags.shared.kernel.PayerType payerType, UUID visitId,
                                   PrescriptionSource source, String pregnancyStatus) {
        ItemSummary item = inventoryFacade.findItemSummary(command.itemId())
                .orElseThrow(() -> new NoSuchElementException("Item not found: " + command.itemId()));
        if (!item.dispensable()) {
            throw new ItemNotDispensableException(command.itemId());
        }

        double requestedQuantity = command.requestedQuantity() == null
                ? command.quantityPrescribed() : command.requestedQuantity().doubleValue();
        String requestedUnit = command.requestedUnit() == null
                ? item.unit() : command.requestedUnit();
        if (requestedQuantity <= 0) {
            throw new IllegalArgumentException("Requested quantity must be positive");
        }
        double factor = command.requestedUnit() == null ? 1
                : inventoryFacade.conversionFactor(command.itemId(), requestedUnit);
        if (com.adags.shared.kernel.DecimalQuantity.multiply(requestedQuantity, factor) != command.quantityPrescribed()) {
            throw new IllegalArgumentException("Prescribed base quantity does not match selected package unit");
        }

        boolean pregnancyPromptRequired = source == PrescriptionSource.DIRECT_SUPPLY
                ? Boolean.TRUE.equals(jdbc.queryForObject("""
                    SELECT gender='FEMALE' AND date_of_birth <= current_date - interval '18 years'
                           AND date_of_birth > current_date - interval '43 years'
                    FROM patient WHERE id=:patient
                    """, new MapSqlParameterSource("patient", patientId), Boolean.class))
                : clinicalFacade.isPregnancyAssessmentApplicable(patientId);
        if (pregnancyPromptRequired
                && (source == PrescriptionSource.ENCOUNTER
                    ? clinicalFacade.findPregnancyStatus(command.encounterId()).isEmpty()
                    : pregnancyStatus == null || !java.util.Set.of("YES", "NO", "UNKNOWN").contains(pregnancyStatus))) {
            throw new IllegalArgumentException("Choose pregnancy status (Yes, No, or Unknown) before prescribing.");
        }

        // Recheck at placement: the picker may have shown stock that was
        // dispensed or expired while the doctor completed the prescription.
        if (inventoryFacade.findFefoBatches(command.itemId(), facilityId).stream()
                .noneMatch(batch -> batch.quantityAvailable() > 0)) {
            throw new IllegalArgumentException("No usable, unexpired stock is available for this medicine.");
        }

        validateQuantityPolicy(item, command, requestedQuantity, requestedUnit, dosageForms.supported(item.form()));
        record SupplyRule(UUID packagingId, String unit, double factor, String mode, String code) {}
        var activeRules = jdbc.query("""
                SELECT r.packaging_id, p.packaging_unit, p.quantity_in_base_units, r.mode, r.pack_service_code
                FROM medicine_supply_rule r JOIN medicine_packaging p ON p.id=r.packaging_id
                WHERE r.item_id=:item AND r.status='APPROVED'
                """, new MapSqlParameterSource("item", command.itemId()), (rs, n) ->
                new SupplyRule((UUID) rs.getObject(1), rs.getString(2), rs.getDouble(3),
                        rs.getString(4), rs.getString(5)));
        SupplyRule rule = activeRules.isEmpty() ? null : activeRules.getFirst();
        String supplyMode = command.supplyMode() == null
                ? rule != null && "PACK_ONLY".equals(rule.mode()) ? "PACK" : "PILL"
                : command.supplyMode();
        if (!"PACK".equals(supplyMode) && !"PILL".equals(supplyMode))
            throw new IllegalArgumentException("Choose pill or pack supply");
        if ("PACK".equals(supplyMode) && rule == null)
            throw new IllegalArgumentException("This medicine has no approved pack selling rule");
        if ("PILL".equals(supplyMode) && rule != null && "PACK_ONLY".equals(rule.mode()))
            throw new IllegalArgumentException("This medicine must be supplied as a full pack");
        boolean solidDose = dosageForms.automaticQuantity(item.form());
        if (!solidDose && "PACK".equals(supplyMode) && !rule.unit().equalsIgnoreCase(requestedUnit))
            throw new IllegalArgumentException("Select the approved full-pack unit for this medicine.");
        double supplyBaseQuantity = solidDose && "PACK".equals(supplyMode)
                ? roundedPackSupply(command.quantityPrescribed(), rule.factor())
                : command.quantityPrescribed();
        // Catalogue prices for manual forms are per selected container, while
        // inventory and dispensing still use the converted base quantity.
        double chargeQuantity = !solidDose ? requestedQuantity
                : "PACK".equals(supplyMode) ? supplyBaseQuantity / rule.factor() : supplyBaseQuantity;
        String chargeCode = solidDose && "PACK".equals(supplyMode) ? rule.code() : item.code();
        if ("PACK".equals(supplyMode)) {
            packBatches.allocateFullPacks(command.itemId(),
                    inventoryFacade.findFefoBatches(command.itemId(), facilityId),
                    supplyBaseQuantity, rule.factor(), rule.packagingId());
        }
        var approvedRoutes = inventoryFacade.approvedAdministrationRoutes(command.itemId());
        String productStrength = DosageForm.fromCatalogue(item.form()) == DosageForm.INJECTION
                ? inventoryFacade.productStrength(command.itemId()) : null;
        if (DosageForm.fromCatalogue(item.form()) == DosageForm.INJECTION &&
                (approvedRoutes.isEmpty() || productStrength == null || productStrength.isBlank())) {
            throw new IllegalArgumentException("Injection requires a recorded concentration and approved administration routes.");
        }
        if (!approvedRoutes.isEmpty() && approvedRoutes.stream()
                .noneMatch(route -> route.equalsIgnoreCase(command.route().trim()))) {
            throw new IllegalArgumentException("Select a route approved for this medicine.");
        }

        UUID prescriptionOrderId = UUID.randomUUID();

        // Posted before the order/line rows exist — same ordering
        // PlaceLabOrderService uses, so a pricing failure (no service_item
        // for this item's code, or no current price for the payer
        // category) rolls the whole transaction back rather than leaving
        // a prescription with nothing to gate against.
        UUID invoiceLineId = billingFacade.postServiceCharge(
                command.encounterId(), patientId, facilityId,
                payerType, chargeCode, chargeQuantity, PRESCRIPTION_ISSUED_EVENT,
                prescriptionOrderId, command.prescribedBy());

        PrescriptionOrder order = (source == PrescriptionSource.ENCOUNTER
                ? PrescriptionOrder.create(command.encounterId(), patientId, facilityId, command.prescribedBy())
                : PrescriptionOrder.forVisit(visitId, patientId, facilityId,
                        source == PrescriptionSource.EXTERNAL_DOCUMENT ? command.prescribedBy() : null,
                        source == PrescriptionSource.DIRECT_SUPPLY ? command.prescribedBy() : null, source))
                .withId(prescriptionOrderId);
        PrescriptionOrder savedOrder = prescriptionOrderRepository.insert(order);

        PrescriptionLine line = PrescriptionLine.create(savedOrder.id(), command.itemId(),
                supplyBaseQuantity, command.dosageInstructions(), invoiceLineId, command.substitutionAllowed(),
                command.route(), command.doseAmount(), command.doseUnit(), command.frequency(), command.durationDays());
        PrescriptionLine savedLine = prescriptionLineRepository.insert(line);
        jdbc.update("""
                UPDATE prescription_line SET treatment_quantity=:treatment, supply_mode=:mode,
                    supply_packaging_id=:packaging, supply_factor=:factor,
                    supply_unit_price_minor=(SELECT gross_minor/quantity FROM invoice_line WHERE id=:invoice)
                WHERE id=:id
                """, new MapSqlParameterSource().addValue("treatment", command.quantityPrescribed())
                .addValue("mode", supplyMode).addValue("packaging", rule == null || !"PACK".equals(supplyMode) ? null : rule.packagingId())
                .addValue("factor", rule == null || !"PACK".equals(supplyMode) ? 1 : rule.factor())
                .addValue("invoice", invoiceLineId).addValue("id", savedLine.id()));
        prescriptionLineRepository.insertUnitSnapshot(new PrescriptionUnitSnapshot(savedLine.id(),
                solidDose && "PACK".equals(supplyMode) ? chargeQuantity : requestedQuantity,
                solidDose && "PACK".equals(supplyMode) ? rule.unit() : requestedUnit,
                solidDose && "PACK".equals(supplyMode) ? rule.factor() : factor, item.unit(), item.form(),
                productStrength == null ? inventoryFacade.productStrength(command.itemId()) : productStrength));

        var event = new java.util.HashMap<String, Object>();
        event.put("prescriptionOrderId", savedOrder.id().toString());
        event.put("prescriptionLineId", savedLine.id().toString());
        if (savedOrder.encounterId() != null) event.put("encounterId", savedOrder.encounterId().toString());
        if (visitId != null) event.put("prescriptionVisitId", visitId.toString());
        event.put("source", source.name());
        event.put("patientId", savedOrder.patientId().toString());
        event.put("itemId", command.itemId().toString());
        event.put("invoiceLineId", invoiceLineId.toString());
        eventPublisher.publish(PRESCRIPTION_ISSUED_EVENT, event);

        // 17-ward-nurse.md §5.1: "system generates 15 slots" — a direct,
        // same-transaction call, not the outbox (nothing in this codebase
        // consumes the outbox today, and the nurse needs this schedule
        // this shift, not eventually). Only when the encounter is under an
        // active admission and the prescriber supplied a schedulable
        // frequency (PRN and a bare null both generate nothing — see
        // PrescriptionFrequency).
        if (source == PrescriptionSource.ENCOUNTER && command.frequency() != null && command.frequency() != PrescriptionFrequency.PRN
                && command.frequency() != PrescriptionFrequency.OTHER
                && (command.durationDays() != null || command.frequency() == PrescriptionFrequency.STAT)) {
            inpatientFacade.findActiveAdmissionId(command.encounterId()).ifPresent(admissionId ->
                    inpatientFacade.generateMedicationAdministrationSchedule(admissionId, savedLine.id(),
                            command.frequency().name(), command.frequency() == PrescriptionFrequency.STAT
                                    ? 1 : command.durationDays(), savedOrder.prescribedAt()));
        }

        return savedLine;
    }

    static double roundedPackSupply(double treatmentQuantity, double packFactor) {
        if (treatmentQuantity <= 0 || packFactor <= 0)
            throw new IllegalArgumentException("Treatment quantity and pack size must be positive");
        var packs = java.math.BigDecimal.valueOf(treatmentQuantity).divide(
                java.math.BigDecimal.valueOf(packFactor), 0, java.math.RoundingMode.CEILING);
        return com.adags.shared.kernel.DecimalQuantity.require(
                packs.multiply(java.math.BigDecimal.valueOf(packFactor)).doubleValue());
    }

    static void validateQuantityPolicy(ItemSummary item, PlacePrescriptionCommand command,
                                               double requestedQuantity, String requestedUnit) {
        validateQuantityPolicy(item, command, requestedQuantity, requestedUnit,
                DosageForm.fromCatalogue(item.form()) != null);
    }

    static void validateQuantityPolicy(ItemSummary item, PlacePrescriptionCommand command,
                                               double requestedQuantity, String requestedUnit,
                                               boolean supportedForm) {
        DosageForm form = DosageForm.fromCatalogue(item.form());
        if (!supportedForm) {
            throw new IllegalArgumentException("Assign a supported dosage form to this medicine before prescribing.");
        }
        if (command.doseAmount() == null || !Double.isFinite(command.doseAmount())
                || command.doseAmount() <= 0 || command.doseUnit() == null || command.doseUnit().isBlank()
                || command.route() == null || command.route().isBlank() || command.frequency() == null) {
            throw new IllegalArgumentException("Dose amount, dose unit, route and frequency are required.");
        }
        PrescriptionFrequency frequency = command.frequency();
        if (frequency == PrescriptionFrequency.OTHER && (command.dosageInstructions() == null
                || command.dosageInstructions().isBlank()
                || command.dosageInstructions().trim().equalsIgnoreCase("As directed"))) {
            throw new IllegalArgumentException("Describe the nonstandard administration schedule.");
        }
        if (frequency != PrescriptionFrequency.STAT && frequency != PrescriptionFrequency.PRN
                && frequency != PrescriptionFrequency.OTHER
                && (command.durationDays() == null || command.durationDays() <= 0)) {
            throw new IllegalArgumentException("Duration in days is required for this schedule.");
        }
        if (form != null && form.automaticQuantity()) {
            if (!form.baseUnit().equalsIgnoreCase(item.unit())) {
                throw new IllegalArgumentException("Solid-dose catalogue base unit must match its dosage form.");
            }
            if (!command.doseUnit().trim().equalsIgnoreCase(item.unit())) {
                throw new IllegalArgumentException("Solid-dose unit must match the medicine's base unit.");
            }
            if (command.doseAmount() != Math.rint(command.doseAmount())
                    || command.doseAmount() > Integer.MAX_VALUE) {
                throw new IllegalArgumentException("Solid-dose amount must be a whole unit.");
            }
            if (frequency != PrescriptionFrequency.PRN && frequency != PrescriptionFrequency.OTHER) {
                try {
                    int administrations = frequency == PrescriptionFrequency.STAT ? 1
                            : com.adags.shared.kernel.DecimalQuantity.multiply(frequency.timesPerDay(), command.durationDays());
                    int expected = com.adags.shared.kernel.DecimalQuantity.multiply(command.doseAmount().intValue(), administrations);
                    if (command.quantityPrescribed() != expected) {
                        throw new IllegalArgumentException("Dispensing quantity must equal dose units × administrations × days.");
                    }
                } catch (ArithmeticException overflow) {
                    throw new IllegalArgumentException("Calculated dispensing quantity is too large.", overflow);
                }
            } // PRN requires an explicit positive supply quantity, checked above.
        } else {
            if (command.requestedQuantity() == null || command.requestedUnit() == null
                    || command.requestedUnit().isBlank()) {
                throw new IllegalArgumentException("Manual dispensing quantity and approved supply unit are required.");
            }
            if (!Double.isFinite(requestedQuantity) || requestedQuantity != Math.rint(requestedQuantity)
                    || requestedQuantity > Integer.MAX_VALUE) {
                throw new IllegalArgumentException("Dispensing package count must be a whole number.");
            }
            String unit = requestedUnit.trim().toUpperCase(java.util.Locale.ROOT);
            if (unit.equals("ML") || unit.equals("MILLILITRE") || unit.equals("G")
                    || unit.equals("GRAM") || unit.equals("UNIT")) {
                throw new IllegalArgumentException("Select an approved supply package, such as a bottle, vial or tube.");
            }
        }
    }
}
