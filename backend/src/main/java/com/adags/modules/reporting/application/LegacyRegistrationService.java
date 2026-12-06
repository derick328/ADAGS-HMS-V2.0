package com.adags.modules.reporting.application;

import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuditRecorder;
import com.adags.shared.authz.AuthorizationService;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** A whitelist of old receptionist registration fields; no triage or clinical payload is returned. */
@Service
public class LegacyRegistrationService {
    private final NamedParameterJdbcTemplate jdbc;
    private final AuthorizationService authorization;
    private final AuditRecorder audit;
    private final ObjectMapper json;

    public LegacyRegistrationService(NamedParameterJdbcTemplate jdbc, AuthorizationService authorization,
                                     AuditRecorder audit, ObjectMapper json) {
        this.jdbc = jdbc;
        this.authorization = authorization;
        this.audit = audit;
        this.json = json;
    }

    public record RegistrationField(String label, String value) {}
    public record LegacyRegistrationEntry(String registrationDate, List<RegistrationField> identity,
                                          List<RegistrationField> contactAndAddress,
                                          List<RegistrationField> insurance,
                                          List<RegistrationField> nextOfKin,
                                          List<RegistrationField> recordDetails) {}

    public List<LegacyRegistrationEntry> forPatient(UUID patientId, Actor actor) {
        if (!authorization.hasPermission(actor, "LEGACY_REGISTRATION_READ")) {
            throw new AccessDeniedException("Missing imported registration permission");
        }
        List<LegacyRegistrationEntry> entries = jdbc.query("""
                SELECT source_payload::text AS payload
                FROM legacy_patient_link
                WHERE patient_id = :patientId
                ORDER BY source_payload->>'registration_date', source_patient_id
                """, Map.of("patientId", patientId), (rs, rowNum) -> project(parse(rs.getString("payload"))));
        if (!entries.isEmpty()) {
            audit.record(actor.userId(), "LEGACY_REGISTRATION_READ", "patient", patientId, patientId);
        }
        return entries;
    }

    private LegacyRegistrationEntry project(JsonNode source) {
        JsonNode kin = source.path("next_of_kin");
        return new LegacyRegistrationEntry(value(source, "registration_date"),
                fields(source,
                        "First name", "first_name", "Middle name", "middle_name",
                        "Last name", "last_name", "Date of birth", "date_of_birth",
                        "Gender", "gender", "Marital status", "marital_status",
                        "National ID", "national_id", "Occupation", "occupation"),
                fields(source,
                        "Phone", "phone", "Email", "email",
                        "Street", "street", "City", "city", "Province", "province",
                        "Postal code", "postal_code", "Country", "country",
                        "Permanent street", "perm_street", "Permanent city", "perm_city",
                        "Permanent province", "perm_province", "Permanent postal code", "perm_postal_code",
                        "Permanent country", "perm_country"),
                fields(source,
                        "Insurance provider", "insurance_provider",
                        "Policy number", "insurance_policy_number",
                        "Member number", "insurance_member_number"),
                fields(kin,
                        "Name", "full_name", "Relationship", "relationship",
                        "Phone", "phone", "Email", "email"),
                fields(source,
                        "Registered by", "created_by", "Record created", "created_at",
                        "Record updated", "updated_at", "Active in old system", "active"));
    }

    private List<RegistrationField> fields(JsonNode source, String... labelAndKey) {
        List<RegistrationField> fields = new ArrayList<>();
        for (int index = 0; index < labelAndKey.length; index += 2) {
            String value = value(source, labelAndKey[index + 1]);
            if (value != null) fields.add(new RegistrationField(labelAndKey[index], value));
        }
        return fields;
    }

    private String value(JsonNode source, String key) {
        JsonNode node = source.path(key);
        if (node.isMissingNode() || node.isNull()) return null;
        String text = node.isBoolean() ? (node.booleanValue() ? "Yes" : "No") : node.asText().trim();
        return text.isEmpty() ? null : text;
    }

    private JsonNode parse(String payload) {
        try {
            return json.readTree(payload);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Invalid stored registration record");
        }
    }
}
