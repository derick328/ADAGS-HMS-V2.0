package com.adags.modules.encounters.api;

import com.adags.modules.clinical.ClinicalFacade;
import com.adags.modules.encounters.domain.EncounterState;
import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuditRecorder;
import com.adags.shared.authz.AuthorizationService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;
import java.util.EnumSet;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.UUID;

/** HOD reviewed corrections to a clinician's own encounter. */
@RestController
@RequestMapping("/api/encounter-changes")
public class EncounterChangeController {
    private static final EnumSet<EncounterState> CORRECTABLE_STATES = EnumSet.of(
            EncounterState.AWAITING_CONSULT, EncounterState.IN_CONSULT, EncounterState.AWAITING_RESULTS);
    private final NamedParameterJdbcTemplate jdbc;
    private final AuthorizationService authorization;
    private final ClinicalFacade clinical;
    private final AuditRecorder audit;

    public EncounterChangeController(NamedParameterJdbcTemplate jdbc, AuthorizationService authorization,
                                     ClinicalFacade clinical, AuditRecorder audit) {
        this.jdbc = jdbc;
        this.authorization = authorization;
        this.clinical = clinical;
        this.audit = audit;
    }

    public record ChangeRequestBody(String targetState, UUID targetProviderId,
                                    @NotBlank @Size(min = 10) String reason) {}
    public record ChangeDecisionBody(@NotBlank String decision, String note) {}
    public record EncounterChangeRequest(UUID id, UUID encounterId, UUID patientId, String patientName,
                                         UUID departmentId, UUID requestedBy, String requesterName, int expectedVersion,
                                         String fromState, UUID fromProviderId, String fromProviderName,
                                         String targetState, UUID targetProviderId, String targetProviderName,
                                         String reason, String status,
                                         UUID decidedBy, String decisionNote, Instant decidedAt, Instant createdAt) {}
    public record EligibleProvider(UUID id, String username) {}

    private static final String SELECT = """
            SELECT r.*, e.patient_id, concat_ws(' ', p.given_name, p.middle_name, p.family_name) AS patient_name,
                   previous.username AS from_provider_name, target.username AS target_provider_name,
                   requester.username AS requester_name
            FROM encounter_change_request r JOIN encounter e ON e.id=r.encounter_id
            JOIN patient p ON p.id=e.patient_id
            LEFT JOIN app_user previous ON previous.id=r.from_provider_id
            LEFT JOIN app_user target ON target.id=r.target_provider_id
            JOIN app_user requester ON requester.id=r.requested_by
            """;

    private EncounterChangeRequest map(java.sql.ResultSet rs, int row) throws java.sql.SQLException {
        return new EncounterChangeRequest((UUID) rs.getObject("id"), (UUID) rs.getObject("encounter_id"),
                (UUID) rs.getObject("patient_id"), rs.getString("patient_name"),
                (UUID) rs.getObject("department_id"), (UUID) rs.getObject("requested_by"), rs.getString("requester_name"),
                rs.getInt("expected_version"), rs.getString("from_state"),
                (UUID) rs.getObject("from_provider_id"), rs.getString("from_provider_name"), rs.getString("target_state"),
                (UUID) rs.getObject("target_provider_id"), rs.getString("target_provider_name"), rs.getString("reason"),
                rs.getString("status"), (UUID) rs.getObject("decided_by"), rs.getString("decision_note"),
                rs.getTimestamp("decided_at") == null ? null : rs.getTimestamp("decided_at").toInstant(),
                rs.getTimestamp("created_at").toInstant());
    }

    private EncounterChangeRequest find(UUID id) {
        return jdbc.query(SELECT + " WHERE r.id=:id", new MapSqlParameterSource("id", id), this::map)
                .stream().findFirst().orElseThrow(() -> new NoSuchElementException("Encounter change request not found"));
    }

    private void requireClinician(Actor actor) {
        if (!authorization.hasPermission(actor, "CONSULTATION_CREATE"))
            throw new AccessDeniedException("Missing CONSULTATION_CREATE permission");
    }

    private boolean isHod(UUID department, UUID user) {
        Integer count = jdbc.queryForObject("""
                SELECT count(*) FROM department_hod h JOIN department d ON d.id=h.department_id
                WHERE h.department_id=:department AND h.user_id=:user AND h.ended_at IS NULL AND d.active
                """, new MapSqlParameterSource().addValue("department", department).addValue("user", user), Integer.class);
        return count != null && count > 0;
    }

    private void validateChange(EncounterChangeRequest request) {
        if (request.targetState() != null) {
            EncounterState from = EncounterState.valueOf(request.fromState());
            EncounterState target = EncounterState.valueOf(request.targetState());
            if (!CORRECTABLE_STATES.contains(target) || !from.canTransitionTo(target)) {
                throw new IllegalArgumentException("Status correction must follow an allowed consultation state transition.");
            }
        }
        if (request.targetProviderId() != null) {
            Integer eligible = jdbc.queryForObject("""
                    SELECT count(*) FROM department_staff s JOIN app_user u ON u.id=s.user_id
                    JOIN department d ON d.id=s.department_id
                    WHERE s.department_id=:department AND s.user_id=:provider
                      AND u.status='ACTIVE' AND d.active AND d.consultation_enabled
                      AND EXISTS (SELECT 1 FROM role_assignment ra JOIN role r ON r.id=ra.role_id
                                  WHERE ra.user_id=u.id AND r.code IN ('DOCTOR','SPECIALIST_DOCTOR','CLINICAL_OFFICER')
                                    AND ra.revoked_at IS NULL AND ra.valid_from<=now()
                                    AND (ra.valid_to IS NULL OR ra.valid_to>now())
                                    AND (ra.scope_type='GLOBAL' OR ra.scope_type='FACILITY' AND ra.scope_id=d.facility_id
                                         OR ra.scope_type='DEPARTMENT' AND ra.scope_id=d.id))
                    """, new MapSqlParameterSource().addValue("department", request.departmentId())
                    .addValue("provider", request.targetProviderId()), Integer.class);
            if (eligible == null || eligible == 0) throw new IllegalArgumentException("New provider must be active in this department.");
        }
        if (request.targetState() == null && request.targetProviderId() != null
                && request.targetProviderId().equals(request.fromProviderId())) {
            throw new IllegalArgumentException("Choose a different provider or status.");
        }
    }

    @GetMapping("/encounters/{encounterId}/providers")
    public List<EligibleProvider> providers(@PathVariable UUID encounterId, @AuthenticationPrincipal Actor actor) {
        requireClinician(actor);
        if (!clinical.hasAuthoredConsultation(encounterId, actor.userId()))
            throw new AccessDeniedException("You may view providers only for an encounter you attended.");
        return jdbc.query("""
                SELECT u.id, u.username FROM encounter e
                JOIN department_staff s ON s.department_id=e.department_id
                JOIN app_user u ON u.id=s.user_id AND u.status='ACTIVE'
                WHERE e.id=:id AND EXISTS (SELECT 1 FROM role_assignment ra JOIN role r ON r.id=ra.role_id
                    WHERE ra.user_id=u.id AND r.code IN ('DOCTOR','SPECIALIST_DOCTOR','CLINICAL_OFFICER')
                      AND ra.revoked_at IS NULL AND ra.valid_from<=now()
                      AND (ra.valid_to IS NULL OR ra.valid_to>now())
                      AND (ra.scope_type='GLOBAL' OR ra.scope_type='FACILITY' AND ra.scope_id=e.facility_id
                           OR ra.scope_type='DEPARTMENT' AND ra.scope_id=e.department_id))
                ORDER BY u.username
                """, new MapSqlParameterSource("id", encounterId),
                (rs, row) -> new EligibleProvider((UUID) rs.getObject("id"), rs.getString("username")));
    }

    @PostMapping("/encounters/{encounterId}")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public EncounterChangeRequest request(@PathVariable UUID encounterId, @Valid @RequestBody ChangeRequestBody body,
                                          @AuthenticationPrincipal Actor actor) {
        requireClinician(actor);
        if (body.reason() == null || body.reason().trim().split("\\s+").length < 10)
            throw new IllegalArgumentException("Explain the reason for change in at least 10 words.");
        if (!clinical.hasAuthoredConsultation(encounterId, actor.userId()))
            throw new AccessDeniedException("You may request changes only for an encounter you attended.");
        if (body.targetState() == null && body.targetProviderId() == null)
            throw new IllegalArgumentException("Choose a new status or provider.");
        Integer appointed = jdbc.queryForObject("""
                SELECT count(*) FROM encounter e JOIN department_hod h ON h.department_id=e.department_id
                WHERE e.id=:id AND h.ended_at IS NULL
                """, new MapSqlParameterSource("id", encounterId), Integer.class);
        if (appointed == null || appointed == 0) throw new IllegalArgumentException("This encounter needs an appointed HOD.");
        var p = new MapSqlParameterSource().addValue("encounter", encounterId).addValue("user", actor.userId())
                .addValue("state", body.targetState()).addValue("provider", body.targetProviderId())
                .addValue("reason", body.reason().trim());
        UUID id = jdbc.queryForObject("""
                INSERT INTO encounter_change_request
                    (encounter_id, department_id, requested_by, expected_version, from_state,
                     from_provider_id, target_state, target_provider_id, reason)
                SELECT e.id, e.department_id, :user, e.version, e.state, e.assigned_provider_id,
                       :state, :provider, :reason
                FROM encounter e JOIN department_hod h ON h.department_id=e.department_id AND h.ended_at IS NULL
                WHERE e.id=:encounter RETURNING id
                """, p, UUID.class);
        EncounterChangeRequest created = find(id);
        validateChange(created);
        audit.record(actor.userId(), "ENCOUNTER_CHANGE_REQUEST", "encounter", encounterId, created.patientId());
        return created;
    }

    @GetMapping("/mine")
    public List<EncounterChangeRequest> mine(@AuthenticationPrincipal Actor actor) {
        requireClinician(actor);
        return jdbc.query(SELECT + " WHERE r.requested_by=:user ORDER BY r.created_at DESC",
                new MapSqlParameterSource("user", actor.userId()), this::map);
    }

    @GetMapping("/hod")
    public List<EncounterChangeRequest> hod(@AuthenticationPrincipal Actor actor) {
        requireClinician(actor);
        Integer appointed = jdbc.queryForObject("""
                SELECT count(*) FROM department_hod h JOIN department d ON d.id=h.department_id
                WHERE h.user_id=:user AND h.ended_at IS NULL AND d.active
                """, new MapSqlParameterSource("user", actor.userId()), Integer.class);
        if (appointed == null || appointed == 0)
            throw new AccessDeniedException("An active HOD appointment is required.");
        return jdbc.query(SELECT + " WHERE r.department_id IN (SELECT h.department_id FROM department_hod h JOIN department d ON d.id=h.department_id WHERE h.user_id=:user AND h.ended_at IS NULL AND d.active) AND r.requested_by<>:user ORDER BY CASE WHEN r.status='PENDING' THEN 0 ELSE 1 END, r.created_at DESC LIMIT 200",
                new MapSqlParameterSource("user", actor.userId()), this::map);
    }

    @PostMapping("/{id}/decision")
    @Transactional
    public EncounterChangeRequest decide(@PathVariable UUID id, @Valid @RequestBody ChangeDecisionBody body,
                                         @AuthenticationPrincipal Actor actor) {
        requireClinician(actor);
        jdbc.queryForObject("SELECT status FROM encounter_change_request WHERE id=:id FOR UPDATE",
                new MapSqlParameterSource("id", id), String.class);
        EncounterChangeRequest request = find(id);
        if (!isHod(request.departmentId(), actor.userId()) || request.requestedBy().equals(actor.userId()))
            throw new AccessDeniedException("Only another current department HOD may decide this request.");
        if (!body.decision().equals("APPROVED") && !body.decision().equals("REJECTED"))
            throw new IllegalArgumentException("Decision must be APPROVED or REJECTED.");
        if (!request.status().equals("PENDING")) throw new IllegalStateException("Already decided.");
        if (body.decision().equals("APPROVED")) {
            var current = jdbc.queryForMap("""
                    SELECT state, assigned_provider_id, version FROM encounter WHERE id=:id FOR UPDATE
                    """, new MapSqlParameterSource("id", request.encounterId()));
            if ((int) current.get("version") != request.expectedVersion()
                    || !current.get("state").equals(request.fromState())
                    || !java.util.Objects.equals(current.get("assigned_provider_id"), request.fromProviderId()))
                throw new IllegalStateException("The encounter changed since this request. Ask the clinician to submit a new request.");
            validateChange(request);
            int updated = jdbc.update("""
                    UPDATE encounter SET state=COALESCE(:state,state),
                        assigned_provider_id=COALESCE(:provider,assigned_provider_id), version=version+1
                    WHERE id=:id AND version=:version
                    """, new MapSqlParameterSource().addValue("id", request.encounterId())
                    .addValue("version", request.expectedVersion()).addValue("state", request.targetState())
                    .addValue("provider", request.targetProviderId()));
            if (updated != 1) throw new IllegalStateException("The encounter changed during approval.");
            jdbc.update("""
                    INSERT INTO encounter_event(encounter_id,from_state,to_state,actor_user_id,reason)
                    VALUES (:id,:fromState,:toState,:actor,:reason)
                    """, new MapSqlParameterSource().addValue("id", request.encounterId())
                    .addValue("fromState", request.fromState())
                    .addValue("toState", request.targetState() == null ? request.fromState() : request.targetState())
                    .addValue("actor", actor.userId()).addValue("reason", "HOD approved correction: " + request.reason()
                            + (request.targetProviderId() == null ? "" : " · provider " + request.targetProviderId())));
        }
        int decided = jdbc.update("""
                UPDATE encounter_change_request SET status=:status, decided_by=:actor,
                    decision_note=:note, decided_at=now() WHERE id=:id AND status='PENDING'
                """, new MapSqlParameterSource().addValue("id", id).addValue("status", body.decision())
                .addValue("actor", actor.userId()).addValue("note", body.note()));
        if (decided != 1) throw new IllegalStateException("Already decided.");
        audit.record(actor.userId(), "ENCOUNTER_CHANGE_" + body.decision(), "encounter",
                request.encounterId(), request.patientId());
        return find(id);
    }
}
