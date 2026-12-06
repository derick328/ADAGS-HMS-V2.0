package com.adags.modules.patients.application;

import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.Map;
import java.util.UUID;

/** Nonclinical provenance for patient identity views. */
@Service
public class LegacyPatientOriginService {
    private final NamedParameterJdbcTemplate jdbc;

    public LegacyPatientOriginService(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public boolean isImported(UUID patientId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS (SELECT 1 FROM legacy_patient_link WHERE patient_id = :patientId)
                """, Map.of("patientId", patientId), Boolean.class));
    }
}
