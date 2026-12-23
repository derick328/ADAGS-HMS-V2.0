package com.adags.modules.clinical.api;

import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuthorizationService;
import com.adags.shared.authz.AuditRecorder;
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
import java.sql.Types;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.UUID;

/** Approval for a new immutable consultation amendment. The encounter state never changes. */
@RestController
@RequestMapping("/api/consultation-corrections")
public class ConsultationCorrectionController {
    private final NamedParameterJdbcTemplate jdbc;
    private final AuthorizationService authorization;
    private final AuditRecorder audit;

    public ConsultationCorrectionController(NamedParameterJdbcTemplate jdbc, AuthorizationService authorization,
                                            AuditRecorder audit) {
        this.jdbc = jdbc;
        this.authorization = authorization;
        this.audit = audit;
    }

    public record CorrectionRequest(UUID id, UUID consultationRecordId, UUID encounterId, UUID patientId, String patientName, UUID departmentId,
                                    UUID requestedBy, String requesterName, String reason, String status, UUID decidedBy,
                                    String decisionNote, Instant decidedAt, UUID correctionRecordId,
                                    Instant createdAt, String originalHpi, String originalPastMedicalHistory,
                                    String originalPastSurgicalHistory, String originalComorbidities,
                                    String originalFamilySocialHistory, String originalExamination,
                                    String originalNotes, String originalTreatmentPlan) {}

    public record CorrectionRequestBody(@NotBlank @Size(min = 10) String reason) {}
    public record DecisionBody(@NotBlank String decision, String note) {}
    public record CorrectionBody(String historyOfPresentingIllness, String pastMedicalHistory,
                                 String pastSurgicalHistory, String comorbidities, String familySocialHistory,
                                 String physicalExamination, String clinicalNotes, String treatmentPlan) {}
    public record AttendedEncounter(UUID id, UUID patientId, String patientName, String state, Instant createdAt) {}

    private static final String SELECT = """
            SELECT req.id, req.consultation_record_id, req.encounter_id, e.patient_id,
                   concat_ws(' ', p.given_name, p.middle_name, p.family_name) AS patient_name, req.department_id,
                   req.requested_by, requester.username AS requester_name, req.reason, req.status, req.decided_by, req.decision_note,
                   req.decided_at, req.correction_record_id, req.created_at,
                   cr.history_of_presenting_illness AS original_hpi,
                   cr.past_medical_history AS original_past_medical_history,
                   cr.past_surgical_history AS original_past_surgical_history,
                   cr.comorbidities AS original_comorbidities,
                   cr.family_social_history AS original_family_social_history,
                   cr.physical_examination AS original_examination,
                   cr.clinical_notes AS original_notes, cr.treatment_plan AS original_treatment_plan
            FROM consultation_correction_request req
            JOIN encounter e ON e.id=req.encounter_id
            JOIN patient p ON p.id=e.patient_id
            JOIN consultation_record cr ON cr.id=req.consultation_record_id
            JOIN app_user requester ON requester.id=req.requested_by
            """;

    private CorrectionRequest map(java.sql.ResultSet rs, int row) throws java.sql.SQLException {
        return new CorrectionRequest((UUID) rs.getObject("id"), (UUID) rs.getObject("consultation_record_id"),
                (UUID) rs.getObject("encounter_id"), (UUID) rs.getObject("patient_id"), rs.getString("patient_name"),
                (UUID) rs.getObject("department_id"),
                (UUID) rs.getObject("requested_by"), rs.getString("requester_name"), rs.getString("reason"), rs.getString("status"),
                (UUID) rs.getObject("decided_by"), rs.getString("decision_note"),
                rs.getTimestamp("decided_at") == null ? null : rs.getTimestamp("decided_at").toInstant(),
                (UUID) rs.getObject("correction_record_id"), rs.getTimestamp("created_at").toInstant(),
                rs.getString("original_hpi"), rs.getString("original_past_medical_history"),
                rs.getString("original_past_surgical_history"), rs.getString("original_comorbidities"),
                rs.getString("original_family_social_history"), rs.getString("original_examination"),
                rs.getString("original_notes"), rs.getString("original_treatment_plan"));
    }

    private CorrectionRequest find(UUID id) {
        return jdbc.query(SELECT + " WHERE req.id=:id", new MapSqlParameterSource("id", id), this::map)
                .stream().findFirst().orElseThrow(() -> new NoSuchElementException("Correction request not found"));
    }

    private void requireClinician(Actor actor) {
        if (!authorization.hasPermission(actor, "CONSULTATION_CREATE")) {
            throw new AccessDeniedException("Missing CONSULTATION_CREATE permission");
        }
    }

    private boolean isHod(UUID departmentId, UUID userId) {
        Integer count = jdbc.queryForObject("""
                SELECT count(*) FROM department_hod h JOIN department d ON d.id=h.department_id
                WHERE h.department_id=:department AND h.user_id=:user AND h.ended_at IS NULL AND d.active
                """, new MapSqlParameterSource().addValue("department", departmentId).addValue("user", userId), Integer.class);
        return count != null && count > 0;
    }

    @GetMapping("/attended-encounters")
    public List<AttendedEncounter> attendedEncounters(@RequestParam(required = false) UUID patientId,
                                                      @RequestParam(defaultValue = "") String q,
                                                      @AuthenticationPrincipal Actor actor) {
        requireClinician(actor);
        return jdbc.query("""
                SELECT e.id, e.patient_id, concat_ws(' ', p.given_name, p.middle_name, p.family_name) AS patient_name,
                       e.state, e.created_at FROM encounter e JOIN patient p ON p.id=e.patient_id
                WHERE EXISTS (SELECT 1 FROM consultation_record cr
                              WHERE cr.encounter_id=e.id AND cr.author_id=:user AND cr.status<>'ABANDONED')
                  AND (CAST(:patientId AS uuid) IS NULL OR e.patient_id=:patientId)
                  AND (:query='' OR p.hospital_no ILIKE :pattern OR p.given_name ILIKE :pattern
                       OR p.family_name ILIKE :pattern OR p.phone ILIKE :pattern)
                ORDER BY e.created_at DESC LIMIT 100
                """, new MapSqlParameterSource("user", actor.userId()).addValue("patientId", patientId, Types.OTHER)
                        .addValue("query", q.trim()).addValue("pattern", "%" + q.trim() + "%"),
                (rs, row) -> new AttendedEncounter((UUID) rs.getObject("id"),
                        (UUID) rs.getObject("patient_id"), rs.getString("patient_name"), rs.getString("state"),
                        rs.getTimestamp("created_at").toInstant()));
    }

    @PostMapping("/records/{recordId}")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public CorrectionRequest request(@PathVariable UUID recordId, @Valid @RequestBody CorrectionRequestBody body,
                                     @AuthenticationPrincipal Actor actor) {
        requireClinician(actor);
        var p = new MapSqlParameterSource().addValue("record", recordId).addValue("user", actor.userId())
                .addValue("reason", body.reason().trim());
        Integer eligible = jdbc.queryForObject("""
                SELECT count(*) FROM consultation_record cr JOIN encounter e ON e.id=cr.encounter_id
                JOIN department_hod h ON h.department_id=e.department_id AND h.ended_at IS NULL
                WHERE cr.id=:record AND cr.author_id=:user AND cr.status='FINALIZED'
                """, p, Integer.class);
        if (eligible == null || eligible == 0) {
            throw new AccessDeniedException("Only the author of a finalized consultation with an appointed HOD may request a correction.");
        }
        UUID id = jdbc.queryForObject("""
                INSERT INTO consultation_correction_request
                    (consultation_record_id, encounter_id, department_id, requested_by, reason)
                SELECT cr.id, cr.encounter_id, e.department_id, :user, :reason
                FROM consultation_record cr JOIN encounter e ON e.id=cr.encounter_id
                WHERE cr.id=:record RETURNING id
                """, p, UUID.class);
        CorrectionRequest created = find(id);
        audit.record(actor.userId(), "CONSULTATION_CORRECTION_REQUEST", "consultation_record", recordId, created.patientId());
        return created;
    }

    @GetMapping("/mine")
    public List<CorrectionRequest> mine(@AuthenticationPrincipal Actor actor) {
        requireClinician(actor);
        return jdbc.query(SELECT + " WHERE req.requested_by=:user ORDER BY req.created_at DESC",
                new MapSqlParameterSource("user", actor.userId()), this::map);
    }

    @GetMapping("/hod")
    public List<CorrectionRequest> hodQueue(@AuthenticationPrincipal Actor actor) {
        requireClinician(actor);
        Integer appointed = jdbc.queryForObject("""
                SELECT count(*) FROM department_hod h JOIN department d ON d.id=h.department_id
                WHERE h.user_id=:user AND h.ended_at IS NULL AND d.active
                """, new MapSqlParameterSource("user", actor.userId()), Integer.class);
        if (appointed == null || appointed == 0)
            throw new AccessDeniedException("An active HOD appointment is required.");
        return jdbc.query(SELECT + " WHERE req.department_id IN (SELECT h.department_id FROM department_hod h JOIN department d ON d.id=h.department_id WHERE h.user_id=:user AND h.ended_at IS NULL AND d.active) AND req.requested_by<>:user ORDER BY CASE WHEN req.status='PENDING' THEN 0 ELSE 1 END, req.created_at DESC LIMIT 200",
                new MapSqlParameterSource("user", actor.userId()), this::map);
    }

    @PostMapping("/{id}/decision")
    @Transactional
    public CorrectionRequest decide(@PathVariable UUID id, @Valid @RequestBody DecisionBody body,
                                    @AuthenticationPrincipal Actor actor) {
        requireClinician(actor);
        CorrectionRequest request = find(id);
        if (!isHod(request.departmentId(), actor.userId()) || request.requestedBy().equals(actor.userId())) {
            throw new AccessDeniedException("Only another current department HOD may decide this request.");
        }
        if (!body.decision().equals("APPROVED") && !body.decision().equals("REJECTED")) {
            throw new IllegalArgumentException("Decision must be APPROVED or REJECTED.");
        }
        int changed = jdbc.update("""
                UPDATE consultation_correction_request
                SET status=:decision, decided_by=:user, decided_at=now(), decision_note=:note
                WHERE id=:id AND status='PENDING'
                """, new MapSqlParameterSource().addValue("id", id).addValue("decision", body.decision())
                .addValue("user", actor.userId()).addValue("note", body.note()));
        if (changed != 1) throw new IllegalStateException("This correction request has already been decided.");
        audit.record(actor.userId(), "CONSULTATION_CORRECTION_" + body.decision(), "consultation_record",
                request.consultationRecordId(), request.patientId());
        return find(id);
    }

    @PostMapping("/{id}/correction")
    @Transactional
    public ConsultationRecordResponse correct(@PathVariable UUID id, @RequestBody CorrectionBody body,
                                              @AuthenticationPrincipal Actor actor) {
        requireClinician(actor);
        CorrectionRequest request = find(id);
        if (!request.requestedBy().equals(actor.userId())) throw new AccessDeniedException("Not your correction request.");
        if (!request.status().equals("APPROVED")) throw new IllegalStateException("HOD approval is required before correcting this consultation.");
        if (body.historyOfPresentingIllness() != null && body.historyOfPresentingIllness().isBlank()
                || body.physicalExamination() != null && body.physicalExamination().isBlank()
                || body.treatmentPlan() != null && body.treatmentPlan().isBlank()) {
            throw new IllegalArgumentException("History, examination, and treatment plan cannot be blank in a finalized correction.");
        }
        var p = new MapSqlParameterSource().addValue("id", id).addValue("user", actor.userId())
                .addValue("hpi", body.historyOfPresentingIllness())
                .addValue("pmh", body.pastMedicalHistory()).addValue("psh", body.pastSurgicalHistory())
                .addValue("comorbidities", body.comorbidities()).addValue("family", body.familySocialHistory())
                .addValue("exam", body.physicalExamination()).addValue("notes", body.clinicalNotes())
                .addValue("plan", body.treatmentPlan());
        UUID newId = jdbc.queryForObject("""
                INSERT INTO consultation_record
                    (encounter_id, author_id, status, history_of_presenting_illness, past_medical_history,
                     past_surgical_history, comorbidities, family_social_history, physical_examination,
                     clinical_notes, treatment_plan, completed_at, amends_id, amendment_reason)
                SELECT cr.encounter_id, cr.author_id, 'FINALIZED', COALESCE(:hpi, cr.history_of_presenting_illness),
                       COALESCE(:pmh, cr.past_medical_history), COALESCE(:psh, cr.past_surgical_history),
                       COALESCE(:comorbidities, cr.comorbidities), COALESCE(:family, cr.family_social_history),
                       COALESCE(:exam, cr.physical_examination), COALESCE(:notes, cr.clinical_notes),
                       COALESCE(:plan, cr.treatment_plan), now(), cr.id, req.reason
                FROM consultation_correction_request req
                JOIN consultation_record cr ON cr.id=req.consultation_record_id
                WHERE req.id=:id AND req.requested_by=:user AND req.status='APPROVED'
                RETURNING id
                """, p, UUID.class);
        int changed = jdbc.update("""
                UPDATE consultation_correction_request SET status='USED', correction_record_id=:newId
                WHERE id=:id AND status='APPROVED'
                """, new MapSqlParameterSource().addValue("id", id).addValue("newId", newId));
        if (changed != 1) throw new IllegalStateException("This approval has already been used.");
        audit.record(actor.userId(), "CONSULTATION_CORRECTED", "consultation_record", newId, request.patientId());
        return jdbc.query("""
                SELECT id, encounter_id, author_id, status, history_of_presenting_illness,
                       past_medical_history, past_surgical_history, comorbidities, family_social_history,
                       physical_examination, clinical_notes, treatment_plan, completed_at, created_at, updated_at
                FROM consultation_record WHERE id=:id
                """, new MapSqlParameterSource("id", newId), (rs, row) -> new ConsultationRecordResponse(
                (UUID) rs.getObject("id"), (UUID) rs.getObject("encounter_id"), (UUID) rs.getObject("author_id"),
                com.adags.modules.clinical.domain.ConsultationRecordStatus.valueOf(rs.getString("status")),
                rs.getString("history_of_presenting_illness"), rs.getString("past_medical_history"),
                rs.getString("past_surgical_history"), rs.getString("comorbidities"),
                rs.getString("family_social_history"), rs.getString("physical_examination"),
                rs.getString("clinical_notes"), rs.getString("treatment_plan"), false, null,
                request.consultationRecordId(), request.reason(),
                rs.getTimestamp("completed_at").toInstant(), rs.getTimestamp("created_at").toInstant(),
                rs.getTimestamp("updated_at").toInstant())).getFirst();
    }
}
