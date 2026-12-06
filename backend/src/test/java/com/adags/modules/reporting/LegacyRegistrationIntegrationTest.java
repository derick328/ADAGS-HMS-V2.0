package com.adags.modules.reporting;

import com.adags.modules.reporting.application.LegacyRegistrationService;
import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuditRecorder;
import com.adags.shared.authz.AuthorizationService;
import com.adags.support.IntegrationTestSupport;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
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

class LegacyRegistrationIntegrationTest extends IntegrationTestSupport {
    @Autowired NamedParameterJdbcTemplate jdbc;

    @Test
    @Transactional
    void onlyDedicatedPermissionCanReadWhitelistedRegistrationFields() {
        UUID patient = jdbc.queryForObject("""
                INSERT INTO patient (hospital_no, given_name, family_name, date_of_birth, gender, phone)
                VALUES (:number, 'Test', 'Patient', DATE '1990-01-01', 'OTHER', '000') RETURNING id
                """, new MapSqlParameterSource("number", "LEGACY-REG-" + UUID.randomUUID()), UUID.class);
        UUID actorId = UUID.randomUUID();
        jdbc.update("""
                INSERT INTO legacy_patient_link
                    (source_system, source_patient_id, patient_id, imported_by, match_method, source_payload)
                VALUES ('TEST', :sourceId, :patientId, :actorId, 'CREATED',
                    '{"registration_date":"2024-02-01","first_name":"Sample","city":"Arusha",
                      "next_of_kin":{"full_name":"Contact","phone":"000"},
                      "blood_group":"A_POSITIVE","patient_allergies":[{"allergen":"hidden"}]}'::jsonb)
                """, new MapSqlParameterSource().addValue("sourceId", UUID.randomUUID())
                .addValue("patientId", patient).addValue("actorId", actorId));
        Actor actor = new Actor(actorId);
        AuthorizationService authorization = mock(AuthorizationService.class);
        AuditRecorder audit = mock(AuditRecorder.class);
        LegacyRegistrationService service = new LegacyRegistrationService(jdbc, authorization, audit, new ObjectMapper());

        assertThatThrownBy(() -> service.forPatient(patient, actor)).isInstanceOf(AccessDeniedException.class);
        verifyNoInteractions(audit);

        when(authorization.hasPermission(actor, "LEGACY_REGISTRATION_READ")).thenReturn(true);
        var entries = service.forPatient(patient, actor);
        assertThat(entries).hasSize(1);
        assertThat(entries.getFirst().identity()).anySatisfy(field -> {
            assertThat(field.label()).isEqualTo("First name");
            assertThat(field.value()).isEqualTo("Sample");
        });
        assertThat(entries.getFirst().contactAndAddress()).anyMatch(field -> field.value().equals("Arusha"));
        assertThat(entries.getFirst().nextOfKin()).anyMatch(field -> field.value().equals("Contact"));
        assertThat(entries.toString()).doesNotContain("hidden", "A_POSITIVE", "blood_group", "patient_allergies");
        verify(audit).record(actorId, "LEGACY_REGISTRATION_READ", "patient", patient, patient);
    }
}
