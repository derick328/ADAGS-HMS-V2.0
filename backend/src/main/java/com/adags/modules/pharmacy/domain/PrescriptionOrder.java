package com.adags.modules.pharmacy.domain;

import java.time.Instant;
import java.util.UUID;

// Header for an encounter prescription, an outside-document prescription,
// or an authorized direct pharmacy supply. PrescriptionLine holds the
// quantity-tracked, payment-gated medicine order.
public record PrescriptionOrder(
        UUID id,
        UUID encounterId,
        UUID patientId,
        UUID facilityId,
        UUID prescribedBy,
        Instant prescribedAt,
        Instant createdAt,
        UUID prescriptionVisitId,
        PrescriptionSource source,
        UUID authorizedBy
) {

    public static PrescriptionOrder create(UUID encounterId, UUID patientId, UUID facilityId, UUID prescribedBy) {
        return new PrescriptionOrder(null, encounterId, patientId, facilityId, prescribedBy, null, null,
                null, PrescriptionSource.ENCOUNTER, null);
    }

    public static PrescriptionOrder forVisit(UUID visitId, UUID patientId, UUID facilityId,
                                             UUID prescriberId, UUID pharmacistId, PrescriptionSource source) {
        if (source == PrescriptionSource.ENCOUNTER) throw new IllegalArgumentException("Visit source required");
        return new PrescriptionOrder(null, null, patientId, facilityId, prescriberId, null, null,
                visitId, source, pharmacistId);
    }

    /** Pre-generated id, so the charge posted before insert (sourceEventId) can point at this order — LabOrder.withId's pattern. */
    public PrescriptionOrder withId(UUID id) {
        return new PrescriptionOrder(id, encounterId, patientId, facilityId, prescribedBy, prescribedAt, createdAt,
                prescriptionVisitId, source, authorizedBy);
    }
}
