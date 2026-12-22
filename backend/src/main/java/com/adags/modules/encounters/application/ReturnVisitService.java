package com.adags.modules.encounters.application;

import com.adags.modules.billing.BillingFacade;
import com.adags.modules.clinical.ClinicalFacade;
import com.adags.modules.encounters.domain.Encounter;
import com.adags.modules.encounters.domain.EncounterRepository;
import com.adags.modules.encounters.domain.EncounterState;
import com.adags.modules.identity.IdentityFacade;
import com.adags.modules.scheduling.SchedulingFacade;
import com.adags.shared.kernel.ConsultationCompletion;
import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuthorizationService;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.LocalDate;
import java.time.Instant;
import java.sql.Timestamp;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Service
public class ReturnVisitService {
    private static final ZoneId FACILITY_ZONE = ZoneId.of("Africa/Dar_es_Salaam");
    private final EncounterRepository encounters;
    private final ClinicalFacade clinical;
    private final BillingFacade billing;
    private final IdentityFacade identity;
    private final NamedParameterJdbcTemplate jdbc;
    private final Clock clock;
    private final SchedulingFacade scheduling;
    private final AuthorizationService authorization;

    public ReturnVisitService(EncounterRepository encounters, ClinicalFacade clinical, BillingFacade billing,
                              IdentityFacade identity, NamedParameterJdbcTemplate jdbc, Clock clock,
                              SchedulingFacade scheduling, AuthorizationService authorization) {
        this.encounters = encounters;
        this.clinical = clinical;
        this.billing = billing;
        this.identity = identity;
        this.jdbc = jdbc;
        this.clock = clock;
        this.scheduling = scheduling;
        this.authorization = authorization;
    }

    public record Eligibility(UUID sourceEncounterId, UUID sourceRecordId, UUID providerId,
                              String providerName, String category, Instant completedAt, LocalDate completedDate,
                              Instant eligibleThrough) {}
    public record Screening(UUID sourceRecordId, UUID providerId, String category, boolean sameProblem) {}
    private record ReferralLine(UUID destinationProviderId, String category, UUID invoiceLineId) {}

    public Optional<Eligibility> preview(UUID patientId, UUID facilityId) {
        return eligible(patientId, facilityId, null);
    }

    private Optional<Eligibility> eligible(UUID patientId, UUID facilityId, UUID newEncounterId) {
        var open = encounters.findOpenByPatientId(patientId);
        if (open.isPresent() && !open.get().id().equals(newEncounterId)
                && open.get().state() != EncounterState.CONSULT_COMPLETE
                && open.get().state() != EncounterState.PENDING_SETTLEMENT) return Optional.empty();
        for (Encounter earlier : encounters.findByPatientId(patientId)) {
            if (earlier.id().equals(newEncounterId) || !earlier.facilityId().equals(facilityId)
                    || !List.of(EncounterState.CONSULT_COMPLETE, EncounterState.PENDING_SETTLEMENT,
                        EncounterState.CLOSED).contains(earlier.state())) continue;
            Optional<ConsultationCompletion> completion = clinical.latestCompletedConsultation(earlier.id());
            if (completion.isEmpty()) continue;
            ConsultationCompletion last = completion.get();
            if (!authorization.hasPermission(new Actor(last.clinicianId()),
                    "CONSULTATION_CREATE", earlier.scope())) continue;
            if (!isAvailableForReturn(last.clinicianId())) continue;
            LocalDate completedDate = last.completedAt().atZone(FACILITY_ZONE).toLocalDate();
            Instant now = clock.instant();
            if (now.isBefore(last.completedAt()) || now.isAfter(last.completedAt().plus(3, ChronoUnit.DAYS))
                    || alreadyUsed(last.recordId())) continue;
            Optional<ReferralLine> referral = latestReferral(earlier.id());
            UUID lineId;
            String category;
            if (referral.isPresent()) {
                ReferralLine leg = referral.get();
                if (!last.clinicianId().equals(leg.destinationProviderId()) || leg.invoiceLineId() == null) continue;
                lineId = leg.invoiceLineId();
                category = leg.category();
            } else {
                lineId = billing.initialConsultationLineId(earlier.id()).orElse(null);
                if (lineId == null) continue;
                category = billing.initialConsultationServiceItemCode(earlier.id());
            }
            if (!billing.isConsultationLinePaidOrCovered(lineId)) continue;
            return Optional.of(new Eligibility(earlier.id(), last.recordId(), last.clinicianId(),
                    identity.findUsername(last.clinicianId()).orElse("Clinician"), category, last.completedAt(),
                    completedDate, last.completedAt().plus(3, ChronoUnit.DAYS)));
        }
        return Optional.empty();
    }

    public void record(Encounter newEncounter, UUID sourceRecordId, boolean sameProblem, UUID actorId) {
        Eligibility current = eligible(newEncounter.patientId(), newEncounter.facilityId(), newEncounter.id())
                .filter(candidate -> candidate.sourceRecordId().equals(sourceRecordId))
                .orElseThrow(() -> new IllegalArgumentException("The free-return offer is no longer available. Check the previous visit and try again."));
        if (sameProblem && newEncounter.appointmentId() != null
                && !current.providerId().equals(scheduling.providerId(newEncounter.appointmentId()))) {
            throw new IllegalArgumentException("This appointment is with another clinician. The free return requires the original clinician.");
        }
        jdbc.update("""
                INSERT INTO consultation_return_screening
                  (encounter_id, source_encounter_id, source_record_id, source_provider_id,
                   source_category, source_completed_at, same_problem, recorded_by)
                VALUES (:encounter, :sourceEncounter, :sourceRecord, :provider, :category,
                        :completedAt, :sameProblem, :actor)
                """, new MapSqlParameterSource().addValue("encounter", newEncounter.id())
                .addValue("sourceEncounter", current.sourceEncounterId())
                .addValue("sourceRecord", current.sourceRecordId())
                .addValue("provider", current.providerId()).addValue("category", current.category())
                .addValue("completedAt", Timestamp.from(current.completedAt()))
                .addValue("sameProblem", sameProblem).addValue("actor", actorId));
    }

    public boolean isAvailableForReturn(UUID clinicianId) {
        return List.of("CLINICAL_OFFICER", "DOCTOR", "SPECIALIST_DOCTOR").stream()
                .flatMap(role -> identity.findActiveUsersWithRole(role).stream())
                .anyMatch(provider -> provider.userId().equals(clinicianId));
    }

    public Optional<Screening> screening(UUID encounterId) {
        return jdbc.query("""
                SELECT source_record_id, source_provider_id, source_category, same_problem
                FROM consultation_return_screening WHERE encounter_id = :encounter
                """, new MapSqlParameterSource("encounter", encounterId), (rs, row) ->
                new Screening((UUID) rs.getObject("source_record_id"),
                        (UUID) rs.getObject("source_provider_id"), rs.getString("source_category"),
                        rs.getBoolean("same_problem"))).stream().findFirst();
    }

    private boolean alreadyUsed(UUID sourceRecordId) {
        Boolean used = jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM consultation_return_screening
                               WHERE source_record_id = :record AND same_problem)
                """, new MapSqlParameterSource("record", sourceRecordId), Boolean.class);
        return Boolean.TRUE.equals(used);
    }

    private Optional<ReferralLine> latestReferral(UUID encounterId) {
        return jdbc.query("""
                SELECT destination_provider_id, destination_category, invoice_line_id
                FROM consultation_referral WHERE encounter_id = :encounter
                ORDER BY referred_at DESC, id DESC LIMIT 1
                """, new MapSqlParameterSource("encounter", encounterId), (rs, row) ->
                new ReferralLine((UUID) rs.getObject("destination_provider_id"),
                        rs.getString("destination_category"), (UUID) rs.getObject("invoice_line_id")))
                .stream().findFirst();
    }
}
