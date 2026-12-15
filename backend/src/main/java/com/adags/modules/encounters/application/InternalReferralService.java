package com.adags.modules.encounters.application;

import com.adags.modules.billing.BillingFacade;
import com.adags.modules.clinical.ClinicalFacade;
import com.adags.modules.encounters.domain.Encounter;
import com.adags.modules.encounters.domain.EncounterEvent;
import com.adags.modules.encounters.domain.EncounterRepository;
import com.adags.modules.encounters.domain.EncounterState;
import com.adags.modules.encounters.domain.StaleEncounterException;
import com.adags.modules.identity.IdentityFacade;
import com.adags.shared.events.DomainEventPublisher;
import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuthorizationService;
import com.adags.shared.authz.ScopeRef;
import com.adags.shared.authz.ScopeType;
import com.adags.shared.kernel.Money;
import com.adags.shared.kernel.UserRef;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.time.Instant;

@Service
public class InternalReferralService {
    private static final List<String> ROLE_CODES = List.of("CLINICAL_OFFICER", "DOCTOR", "SPECIALIST_DOCTOR");
    private final EncounterRepository encounters;
    private final ClinicalFacade clinical;
    private final BillingFacade billing;
    private final IdentityFacade identity;
    private final NamedParameterJdbcTemplate jdbc;
    private final DomainEventPublisher events;
    private final AuthorizationService authorization;

    public InternalReferralService(EncounterRepository encounters, ClinicalFacade clinical, BillingFacade billing,
                                   IdentityFacade identity, NamedParameterJdbcTemplate jdbc, DomainEventPublisher events,
                                   AuthorizationService authorization) {
        this.encounters = encounters;
        this.clinical = clinical;
        this.billing = billing;
        this.identity = identity;
        this.jdbc = jdbc;
        this.events = events;
        this.authorization = authorization;
    }

    public record Candidate(UUID providerId, String username, String category, UUID departmentId,
                            Long feeAmountMinor, String currencyCode, int queueDepth) {}

    public record ReferralSummary(UUID id, UUID sourceProviderId, String sourceUsername,
                                  String reason, Instant referredAt) {}

    public List<ReferralSummary> history(UUID encounterId) {
        record Row(UUID id, UUID sourceProviderId, String reason, Instant referredAt) {}
        List<Row> rows = jdbc.query("""
                SELECT id, source_provider_id, reason, referred_at FROM consultation_referral
                WHERE encounter_id = :encounter ORDER BY referred_at DESC
                """, new MapSqlParameterSource("encounter", encounterId), (rs, row) ->
                new Row((UUID) rs.getObject("id"), (UUID) rs.getObject("source_provider_id"),
                        rs.getString("reason"), rs.getTimestamp("referred_at").toInstant()));
        return rows.stream().map(row -> new ReferralSummary(row.id(), row.sourceProviderId(),
                identity.findUsername(row.sourceProviderId()).orElse("Clinician"), row.reason(), row.referredAt()))
                .toList();
    }

    public UUID latestPaymentLineId(UUID encounterId) {
        List<UUID> lines = jdbc.query("""
                SELECT invoice_line_id FROM consultation_referral
                WHERE encounter_id = :encounter
                ORDER BY referred_at DESC, id DESC LIMIT 1
                """, new MapSqlParameterSource("encounter", encounterId),
                (rs, row) -> (UUID) rs.getObject("invoice_line_id"));
        return lines.isEmpty() ? null : lines.getFirst();
    }

    public boolean hasReferral(UUID encounterId) {
        Boolean found = jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM consultation_referral WHERE encounter_id = :encounter)
                """, new MapSqlParameterSource("encounter", encounterId), Boolean.class);
        return Boolean.TRUE.equals(found);
    }

    public List<Candidate> candidates(Encounter encounter) {
        String source = sourceCategory(encounter.id());
        Map<UUID, UserRef> users = new LinkedHashMap<>();
        for (String role : ROLE_CODES) {
            for (UserRef user : identity.findActiveUsersWithRole(role)) users.put(user.userId(), user);
        }
        List<Candidate> result = new ArrayList<>();
        for (UserRef user : users.values()) {
            if (user.userId().equals(encounter.assignedProviderId())) continue;
            UUID departmentId = departmentFor(user.userId(), encounter.facilityId(), encounter.departmentId());
            if (departmentId == null) continue;
            String destination = billing.consultationServiceItemCode(user.userId());
            if (!allowed(source, destination)) continue;
            Money fee = charged(source, destination)
                    ? billing.availableConsultationFee(user.userId(), encounter.payerType()).orElse(null)
                    : new Money(0, "TZS");
            result.add(new Candidate(user.userId(), user.username(), destination, departmentId,
                    fee == null ? null : fee.amountMinor(), fee == null ? null : fee.currencyCode(),
                    encounters.countByAssignedProviderAndState(user.userId(), EncounterState.AWAITING_CONSULT)));
        }
        return result;
    }

    @Transactional
    public Encounter finalizeAndRefer(FinalizeConsultationCommand command, Encounter encounter) {
        if (encounter.state() != EncounterState.IN_CONSULT) {
            throw new InvalidEncounterTransitionException(encounter.state(), EncounterState.AWAITING_CONSULT);
        }
        UUID destinationId = command.destinationProviderId();
        if (destinationId == null || destinationId.equals(command.doctorId())
                || command.referralReason() == null || command.referralReason().isBlank()) {
            throw new IllegalArgumentException("Another clinician and a referral reason are required");
        }
        Candidate destination = candidates(encounter).stream()
                .filter(candidate -> candidate.providerId().equals(destinationId) && candidate.feeAmountMinor() != null).findFirst()
                .orElseThrow(() -> new IllegalArgumentException("This clinician is not an eligible referral destination"));
        String sourceCategory = sourceCategory(encounter.id());
        UUID sourceRecordId = clinical.openConsultationRecord(encounter.id(), command.doctorId());
        clinical.finalizeConsultationRecord(encounter.id(), command.doctorId(),
                command.retrospectiveCompletion(), command.retrospectiveNote());
        UUID referralId = UUID.randomUUID();
        UUID invoiceLineId = charged(sourceCategory, destination.category())
                ? billing.postServiceCharge(encounter.id(), encounter.patientId(), encounter.facilityId(),
                    encounter.payerType(), destination.category(), 1, "ConsultationReferred", referralId, command.doctorId())
                : null;
        boolean bypassed = invoiceLineId != null && billing.hasActivePaymentBypass(encounter.id());
        if (bypassed) billing.authorizeConsumption(invoiceLineId, command.doctorId());
        jdbc.update("""
                INSERT INTO consultation_referral (id, encounter_id, facility_id, source_record_id,
                    source_provider_id, destination_provider_id, source_category, destination_category,
                    reason, invoice_line_id)
                VALUES (:id, :encounter, :facility, :record, :source, :destination, :sourceCategory,
                    :destinationCategory, :reason, :line)
                """, new MapSqlParameterSource().addValue("id", referralId)
                .addValue("encounter", encounter.id()).addValue("facility", encounter.facilityId())
                .addValue("record", sourceRecordId).addValue("source", command.doctorId())
                .addValue("destination", destinationId).addValue("sourceCategory", sourceCategory)
                .addValue("destinationCategory", destination.category())
                .addValue("reason", command.referralReason().trim()).addValue("line", invoiceLineId));
        EncounterState target = invoiceLineId == null || bypassed
                ? EncounterState.AWAITING_CONSULT : EncounterState.AWAITING_PAYMENT;
        int moved = jdbc.update("""
                UPDATE encounter SET assigned_provider_id = :provider, department_id = :department,
                    state = :state, version = version + 1
                WHERE id = :id AND state = 'IN_CONSULT' AND version = :version
                """, new MapSqlParameterSource().addValue("provider", destinationId)
                .addValue("department", destination.departmentId()).addValue("state", target.name())
                .addValue("id", encounter.id()).addValue("version", encounter.version()));
        if (moved != 1) throw new StaleEncounterException(encounter.id(), encounter.version());
        encounters.insertEvent(new EncounterEvent(null, encounter.id(), encounter.state(), target,
                command.doctorId(), null, command.referralReason().trim()));
        events.publish("ConsultationReferred", Map.of("encounterId", encounter.id().toString(),
                "referralId", referralId.toString(), "destinationProviderId", destinationId.toString()));
        return encounters.findById(encounter.id()).orElseThrow();
    }

    private UUID departmentFor(UUID providerId, UUID facilityId, UUID currentDepartmentId) {
        List<UUID> matches = jdbc.query("""
                SELECT d.id FROM department_staff ds JOIN department d ON d.id = ds.department_id
                WHERE ds.user_id = :provider AND d.facility_id = :facility AND d.active AND d.consultation_enabled
                ORDER BY ds.is_primary DESC, d.code
                """, new MapSqlParameterSource().addValue("provider", providerId)
                .addValue("facility", facilityId), (rs, row) -> (UUID) rs.getObject("id"));
        UUID assigned = matches.stream().filter(departmentId -> authorization.hasPermission(new Actor(providerId),
                "CONSULTATION_CREATE", ScopeRef.of(ScopeType.DEPARTMENT, departmentId)))
                .findFirst().orElse(null);
        if (assigned != null) return assigned;
        return currentDepartmentId != null && authorization.hasPermission(new Actor(providerId),
                "CONSULTATION_CREATE", ScopeRef.of(ScopeType.DEPARTMENT, currentDepartmentId))
                ? currentDepartmentId : null;
    }

    private String sourceCategory(UUID encounterId) {
        List<String> previous = jdbc.query("""
                SELECT destination_category FROM consultation_referral
                WHERE encounter_id = :encounter ORDER BY referred_at DESC, id DESC LIMIT 1
                """, new MapSqlParameterSource("encounter", encounterId),
                (rs, row) -> rs.getString("destination_category"));
        if (!previous.isEmpty()) return previous.getFirst();
        List<String> freeReturn = jdbc.query("""
                SELECT source_category FROM consultation_return_screening
                WHERE encounter_id = :encounter AND same_problem
                """, new MapSqlParameterSource("encounter", encounterId),
                (rs, row) -> rs.getString("source_category"));
        return freeReturn.isEmpty() ? billing.initialConsultationServiceItemCode(encounterId) : freeReturn.getFirst();
    }

    static boolean allowed(String source, String destination) {
        int from = tier(source), to = tier(destination);
        return from >= 0 && to >= from;
    }

    static boolean charged(String source, String destination) {
        return "CONSULT_SPECIALIST".equals(destination)
                || "CONSULT_CLINICAL_OFFICER".equals(source) && "CONSULT_GENERAL".equals(destination);
    }

    private static int tier(String category) {
        return switch (category) {
            case "CONSULT_CLINICAL_OFFICER" -> 0;
            case "CONSULT_GENERAL" -> 1;
            case "CONSULT_SPECIALIST" -> 2;
            default -> -1;
        };
    }
}
