package com.adags.modules.reporting;

import com.adags.modules.reporting.application.LegacyClinicalHistoryService;
import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuditRecorder;
import com.adags.shared.authz.AuthorizationService;
import com.adags.shared.authz.PolicyResult;
import com.adags.shared.authz.ScopeRef;
import com.adags.shared.authz.ScopeType;
import com.adags.support.IntegrationTestSupport;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class LegacyClinicalHistoryIntegrationTest extends IntegrationTestSupport {
    private static final UUID FACILITY = UUID.fromString("00000000-0000-0000-0000-000000000001");

    @Autowired NamedParameterJdbcTemplate jdbc;

    @Test
    @Transactional
    void historyRequiresPatientAccessAndAuditsAnAllowedRead() {
        UUID patient = patient();
        UUID record = record(patient);
        UUID visit = jdbc.queryForObject("""
                INSERT INTO legacy_clinical_record
                  (source_system, source_table, source_id, patient_id, facility_id,
                   occurred_at, source_local_at, source_status, title, payload, imported_by)
                VALUES ('TEST', 'appointments', :sourceId, :patientId, :facilityId,
                        TIMESTAMPTZ '2026-01-01 04:00:00+00',
                        TIMESTAMP '2026-01-01 07:00:00', 'COMPLETED', 'Visit', '{}'::jsonb, :actorId)
                RETURNING id
                """, new MapSqlParameterSource().addValue("sourceId", UUID.randomUUID())
                .addValue("patientId", patient).addValue("facilityId", FACILITY)
                .addValue("actorId", UUID.randomUUID()), UUID.class);
        jdbc.update("""
                INSERT INTO legacy_clinical_record
                  (source_system, source_table, source_id, patient_id, facility_id,
                   occurred_at, source_local_at, title, payload, imported_by)
                VALUES ('TEST', 'triage_assessments', :sourceId, :patientId, :facilityId,
                        TIMESTAMPTZ '2026-01-01 05:00:00+00',
                        TIMESTAMP '2026-01-01 08:00:00', 'Triage', '{}'::jsonb, :actorId)
                """, new MapSqlParameterSource().addValue("sourceId", UUID.randomUUID())
                .addValue("patientId", patient).addValue("facilityId", FACILITY)
                .addValue("actorId", UUID.randomUUID()));
        Actor actor = new Actor(UUID.randomUUID());
        AuthorizationService authorization = mock(AuthorizationService.class);
        AuditRecorder audit = mock(AuditRecorder.class);
        LegacyClinicalHistoryService history = new LegacyClinicalHistoryService(jdbc, authorization, audit,
                new ObjectMapper());
        when(authorization.hasPermission(actor, "CLINICAL_NOTE_READ")).thenReturn(true);
        ScopeRef scope = ScopeRef.of(ScopeType.FACILITY, FACILITY);
        when(authorization.checkPatientAccess(actor, "CLINICAL_NOTE_READ", patient, scope))
                .thenReturn(PolicyResult.BREAK_GLASS_REQUIRED);
        when(authorization.checkPatientAccess(actor, "PATIENT_READ_VISIT_HISTORY", patient, scope))
                .thenReturn(PolicyResult.BREAK_GLASS_REQUIRED);

        assertThatThrownBy(() -> history.forPatient(patient, actor, 100, 0))
                .isInstanceOf(AccessDeniedException.class);
        verifyNoInteractions(audit);

        when(authorization.checkPatientAccess(actor, "CLINICAL_NOTE_READ", patient, scope))
                .thenReturn(PolicyResult.ALLOWED);
        when(authorization.checkPatientAccess(actor, "PATIENT_READ_VISIT_HISTORY", patient, scope))
                .thenReturn(PolicyResult.ALLOWED);
        var visible = history.forPatient(patient, actor, 100, 0);
        assertThat(visible).hasSize(2);
        assertThat(visible).extracting(row -> row.id()).containsExactlyInAnyOrder(record, visit);
        assertThat(visible.stream().filter(row -> row.id().equals(record)).findFirst().orElseThrow()
                .payload().get("history_of_presenting_illness").asText())
                .isEqualTo("Synthetic symptom");
        verify(audit).record(actor.userId(), "CLINICAL_HISTORY_READ", "patient", patient, patient);
    }

    @Test
    @Transactional
    void importedClinicalContentCannotBeChangedInPlace() {
        UUID record = record(patient());
        assertThatThrownBy(() -> jdbc.update("UPDATE legacy_clinical_record SET title = 'Changed' WHERE id = :id",
                new MapSqlParameterSource("id", record)))
                .isInstanceOf(DataAccessException.class)
                .hasMessageContaining("Historical clinical records are immutable");
    }

    private UUID patient() {
        return jdbc.queryForObject("""
                INSERT INTO patient (hospital_no, given_name, family_name, date_of_birth, gender, phone)
                VALUES (:number, 'Synthetic', 'Patient', DATE '1990-01-01', 'OTHER', '000') RETURNING id
                """, new MapSqlParameterSource("number", "HISTORY-" + UUID.randomUUID()), UUID.class);
    }

    private UUID record(UUID patient) {
        return jdbc.queryForObject("""
                INSERT INTO legacy_clinical_record
                    (source_system, source_table, source_id, patient_id, facility_id,
                     occurred_at, source_local_at, source_status, title, payload, imported_by)
                VALUES ('TEST', 'medical_records', :sourceId, :patientId, :facilityId,
                        TIMESTAMPTZ '2026-01-01 06:00:00+00',
                        TIMESTAMP '2026-01-01 09:00:00', 'FINALIZED', 'Consultation',
                        '{"history_of_presenting_illness":"Synthetic symptom"}'::jsonb, :actorId)
                RETURNING id
                """, new MapSqlParameterSource()
                .addValue("sourceId", UUID.randomUUID()).addValue("patientId", patient)
                .addValue("facilityId", FACILITY).addValue("actorId", UUID.randomUUID()), UUID.class);
    }
}
