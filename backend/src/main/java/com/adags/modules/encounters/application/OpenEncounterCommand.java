package com.adags.modules.encounters.application;

import java.util.UUID;

// 05-receptionist.md §5.2: "send to triage" — check-in opens an Encounter,
// it does not create an appointment (⚠7).
public record OpenEncounterCommand(
        UUID patientId,
        UUID departmentId,
        /** Non-null only when the patient arrived against a booked appointment — ⚠7. */
        UUID appointmentId,
        UUID actorUserId,
        UUID facilityId,
        UUID sourceConsultationRecordId,
        Boolean sameProblem
) {
    public OpenEncounterCommand(UUID patientId, UUID departmentId, UUID appointmentId, UUID actorUserId, UUID facilityId) {
        this(patientId, departmentId, appointmentId, actorUserId, facilityId, null, null);
    }
    public OpenEncounterCommand(UUID patientId, UUID departmentId, UUID appointmentId, UUID actorUserId) {
        this(patientId, departmentId, appointmentId, actorUserId, null, null, null);
    }
}
