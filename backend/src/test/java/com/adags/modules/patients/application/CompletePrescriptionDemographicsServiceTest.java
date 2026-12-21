package com.adags.modules.patients.application;

import com.adags.modules.patients.domain.Patient;
import com.adags.modules.patients.domain.PatientRepository;
import com.adags.shared.authz.AuditRecorder;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

class CompletePrescriptionDemographicsServiceTest {
    private final NamedParameterJdbcTemplate jdbc = mock(NamedParameterJdbcTemplate.class);
    private final PatientRepository patients = mock(PatientRepository.class);
    private final AuditRecorder audit = mock(AuditRecorder.class);
    private final CompletePrescriptionDemographicsService service = new CompletePrescriptionDemographicsService(
            jdbc, patients, audit, Clock.fixed(Instant.parse("2026-12-21T00:00:00Z"), ZoneOffset.UTC));

    @Test
    void refusesToCompleteDemographicsWithoutPrescriptionVisitAtFacility() {
        UUID patientId = UUID.randomUUID();
        UUID facilityId = UUID.randomUUID();
        when(patients.findById(patientId)).thenReturn(Optional.of(new Patient(patientId, "H-1", "Asha", null,
                "Mushi", null, false, null, null, null, "0712345678", null, null, true, true, null)));
        when(jdbc.queryForObject(any(String.class), any(MapSqlParameterSource.class), eq(Integer.class))).thenReturn(0);

        assertThatThrownBy(() -> service.complete(patientId, 25, "FEMALE", facilityId, UUID.randomUUID()))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("No prescription visit");
        verify(jdbc, never()).update(any(String.class), any(MapSqlParameterSource.class));
    }

    @Test
    void derivesEstimatedBirthDateFromAgeAfterFacilityCheck() {
        UUID patientId = UUID.randomUUID();
        UUID facilityId = UUID.randomUUID();
        Patient pending = new Patient(patientId, "H-1", "Asha", null, "Mushi", null, false,
                null, null, null, "0712345678", null, null, true, true, null);
        Patient completed = new Patient(patientId, "H-1", "Asha", null, "Mushi",
                LocalDate.of(2001, 12, 21), true, "FEMALE", null, null, "0712345678", null, null, true, true, null);
        when(patients.findById(patientId)).thenReturn(Optional.of(pending), Optional.of(completed));
        when(jdbc.queryForObject(any(String.class), any(MapSqlParameterSource.class), eq(Integer.class))).thenReturn(1);
        when(jdbc.update(any(String.class), any(MapSqlParameterSource.class))).thenReturn(1);

        service.complete(patientId, 25, "FEMALE", facilityId, UUID.randomUUID());

        verify(jdbc).update(any(String.class), argThat((MapSqlParameterSource params) ->
                LocalDate.of(2001, 12, 21).equals(params.getValue("dob"))
                        && "FEMALE".equals(params.getValue("gender"))));
    }
}
