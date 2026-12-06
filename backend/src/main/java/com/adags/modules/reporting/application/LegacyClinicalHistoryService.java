package com.adags.modules.reporting.application;

import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuditRecorder;
import com.adags.shared.authz.AuthorizationService;
import com.adags.shared.authz.PolicyResult;
import com.adags.shared.authz.ScopeRef;
import com.adags.shared.authz.ScopeType;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

/** A bounded patient history projection; imported records cannot enter live workflows. */
@Service
public class LegacyClinicalHistoryService {
    private final NamedParameterJdbcTemplate jdbc;
    private final AuthorizationService authorization;
    private final AuditRecorder audit;
    private final ObjectMapper json;

    public LegacyClinicalHistoryService(NamedParameterJdbcTemplate jdbc, AuthorizationService authorization,
                                        AuditRecorder audit, ObjectMapper json) {
        this.jdbc = jdbc;
        this.authorization = authorization;
        this.audit = audit;
        this.json = json;
    }

    public record LegacyClinicalRecord(UUID id, UUID sourceId, String sourceTable, UUID parentSourceId,
                                       String parentSourceTable, Instant occurredAt, LocalDateTime sourceLocalAt,
                                       String sourceTimezone, String sourceStatus, String authorSnapshot,
                                       String title, JsonNode payload) {
    }

    private record ScopedRecord(UUID facilityId, LegacyClinicalRecord record) {
    }

    public List<LegacyClinicalRecord> forPatient(UUID patientId, Actor actor, int limit, int offset) {
        if (limit < 1 || limit > 100 || offset < 0) {
            throw new IllegalArgumentException("Use a limit from 1 to 100 and a nonnegative offset");
        }
        if (!authorization.hasPermission(actor, "CLINICAL_NOTE_READ")) {
            throw new AccessDeniedException("Missing clinical history permission");
        }
        List<ScopedRecord> rows = jdbc.query("""
                SELECT id, source_id, source_table, parent_source_id, parent_source_table,
                       facility_id, occurred_at, source_local_at, source_timezone,
                       source_status, author_snapshot, title, payload
                FROM legacy_clinical_record
                WHERE patient_id = :patientId
                  AND (source_table IN ('medical_records', 'lab_requests', 'lab_results', 'prescriptions')
                       OR (source_table = 'appointments' AND source_status IN ('IN_PROGRESS', 'COMPLETED')))
                ORDER BY occurred_at DESC, id DESC
                LIMIT :limit OFFSET :offset
                """, new MapSqlParameterSource().addValue("patientId", patientId)
                .addValue("limit", limit).addValue("offset", offset), (rs, rowNum) ->
                new ScopedRecord((UUID) rs.getObject("facility_id"), new LegacyClinicalRecord(
                        (UUID) rs.getObject("id"), (UUID) rs.getObject("source_id"),
                        rs.getString("source_table"), (UUID) rs.getObject("parent_source_id"),
                        rs.getString("parent_source_table"), rs.getTimestamp("occurred_at").toInstant(),
                        rs.getObject("source_local_at", LocalDateTime.class),
                        rs.getString("source_timezone"), rs.getString("source_status"),
                        rs.getString("author_snapshot"), rs.getString("title"),
                        parsePayload(rs.getString("payload")))));
        List<LegacyClinicalRecord> visible = rows.stream().filter(row ->
                authorization.checkPatientAccess(actor, permissionFor(row.record().sourceTable()), patientId,
                        ScopeRef.of(ScopeType.FACILITY, row.facilityId())) == PolicyResult.ALLOWED)
                .map(ScopedRecord::record).toList();
        if (!rows.isEmpty() && visible.isEmpty()) {
            throw new AccessDeniedException("Clinical history access denied");
        }
        if (!visible.isEmpty()) {
            audit.record(actor.userId(), "CLINICAL_HISTORY_READ", "patient", patientId, patientId);
        }
        return visible;
    }

    private String permissionFor(String sourceTable) {
        return switch (sourceTable) {
            case "appointments" -> "PATIENT_READ_VISIT_HISTORY";
            case "lab_requests", "lab_results" -> "LAB_RESULT_READ";
            case "prescriptions", "dispensed_items" -> "PRESCRIPTION_READ";
            default -> "CLINICAL_NOTE_READ";
        };
    }

    private JsonNode parsePayload(String text) {
        try {
            return json.readTree(text);
        } catch (JsonProcessingException exception) {
            // The exception can embed a fragment of the clinical JSON.
            throw new IllegalStateException("Invalid stored historical record");
        }
    }
}
