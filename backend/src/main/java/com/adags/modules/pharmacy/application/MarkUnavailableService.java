package com.adags.modules.pharmacy.application;

import com.adags.modules.billing.BillingFacade;
import com.adags.modules.pharmacy.domain.PrescriptionLine;
import com.adags.modules.pharmacy.domain.PrescriptionLineRepository;
import com.adags.shared.events.DomainEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;

import java.util.Map;
import java.util.NoSuchElementException;
import java.util.UUID;

// 12-pharmacist.md §5.2: "Pharmacist marks the line UNAVAILABLE with a
// reason -> doctor notified to re-prescribe or cancel. Already paid:
// refund the line through the accountant path. Unpaid: charge voided
// automatically." Doctor notification is a future notifications-module
// concern (doesn't exist yet) — this publishes the event a consumer will
// subscribe to, the same honest-stub treatment SpecimenRejected gets.
@Service
public class MarkUnavailableService {

    private static final String EVENT = "PrescriptionItemUnavailable";

    private final PrescriptionLineRepository prescriptionLineRepository;
    private final BillingFacade billingFacade;
    private final DomainEventPublisher eventPublisher;
    private final NamedParameterJdbcTemplate jdbc;

    public MarkUnavailableService(
            PrescriptionLineRepository prescriptionLineRepository,
            BillingFacade billingFacade,
            DomainEventPublisher eventPublisher,
            NamedParameterJdbcTemplate jdbc
    ) {
        this.prescriptionLineRepository = prescriptionLineRepository;
        this.billingFacade = billingFacade;
        this.eventPublisher = eventPublisher;
        this.jdbc = jdbc;
    }

    @Transactional
    public PrescriptionLine markUnavailable(UUID prescriptionLineId, String reason, UUID actorUserId) {
        PrescriptionLine line = prescriptionLineRepository.findById(prescriptionLineId)
                .orElseThrow(() -> new NoSuchElementException("Prescription line not found: " + prescriptionLineId));

        PrescriptionLine updated = line.markUnavailable(reason);
        PrescriptionLine saved = prescriptionLineRepository.update(updated);

        // false means something was already settled against this charge —
        // left for the accountant's (not-yet-built) refund path, per the
        // spec's own "refund the line through the accountant path" for
        // that case; refundNeeded in the event payload flags it for
        // whichever consumer eventually handles that.
        boolean voided = billingFacade.voidUnpaidServiceCharge(line.invoiceLineId(), "Item unavailable: " + reason, actorUserId);

        jdbc.update("""
                UPDATE prescription_visit v SET status='COMPLETED',completed_at=now(),updated_at=now()
                WHERE v.id=(SELECT o.prescription_visit_id FROM prescription_order o WHERE o.id=:order)
                  AND NOT EXISTS (SELECT 1 FROM prescription_order o JOIN prescription_line l ON l.prescription_order_id=o.id
                                  WHERE o.prescription_visit_id=v.id AND l.status IN ('AWAITING_DISPENSE','PARTIALLY_DISPENSED'))
                """, new MapSqlParameterSource("order", line.prescriptionOrderId()));

        eventPublisher.publish(EVENT, Map.of(
                "prescriptionLineId", saved.id().toString(),
                "itemId", saved.itemId().toString(),
                "reason", reason,
                "refundNeeded", String.valueOf(!voided)));

        return saved;
    }
}
