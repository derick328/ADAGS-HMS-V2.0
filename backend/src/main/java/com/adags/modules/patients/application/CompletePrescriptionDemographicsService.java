package com.adags.modules.patients.application;

import com.adags.modules.patients.domain.Patient;
import com.adags.modules.patients.domain.PatientRepository;
import com.adags.shared.authz.AuditRecorder;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.LocalDate;
import java.util.Set;
import java.util.UUID;

@Service
public class CompletePrescriptionDemographicsService {
    private final NamedParameterJdbcTemplate jdbc;
    private final PatientRepository patients;
    private final AuditRecorder audit;
    private final Clock clock;

    public CompletePrescriptionDemographicsService(NamedParameterJdbcTemplate jdbc, PatientRepository patients,
            AuditRecorder audit, Clock clock) {
        this.jdbc = jdbc;
        this.patients = patients;
        this.audit = audit;
        this.clock = clock;
    }

    @Transactional
    public Patient complete(UUID patientId, int ageYears, String gender, UUID facilityId, UUID actorId) {
        if (ageYears < 0 || ageYears > 120) throw new IllegalArgumentException("Age must be between 0 and 120 years.");
        if (!Set.of("MALE", "FEMALE", "OTHER", "PREFER_NOT_TO_SAY").contains(gender))
            throw new IllegalArgumentException("Choose a valid gender.");
        Patient patient = patients.findById(patientId).orElseThrow();
        if (!patient.identityProvisional()) throw new IllegalArgumentException("This patient is not provisionally registered.");
        Integer visits = jdbc.queryForObject("""
                SELECT count(*) FROM prescription_visit WHERE patient_id=:patient AND facility_id=:facility
                """, new MapSqlParameterSource().addValue("patient", patient.id())
                .addValue("facility", facilityId), Integer.class);
        if (visits == null || visits == 0) throw new IllegalArgumentException("No prescription visit at this facility.");
        LocalDate estimatedBirthDate = LocalDate.now(clock).minusYears(ageYears);
        int updated = jdbc.update("""
                UPDATE patient SET date_of_birth=:dob, dob_is_estimated=true, gender=:gender
                WHERE id=:id AND identity_provisional AND merged_into_id IS NULL
                """, new MapSqlParameterSource().addValue("dob", estimatedBirthDate)
                .addValue("gender", gender).addValue("id", patient.id()));
        if (updated != 1) throw new IllegalStateException("Patient demographics could not be updated.");
        audit.record(actorId, "PRESCRIPTION_PATIENT_DEMOGRAPHICS_COMPLETED", "PATIENT", patient.id(), patient.id());
        return patients.findById(patient.id()).orElseThrow();
    }
}
