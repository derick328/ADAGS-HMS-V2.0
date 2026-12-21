package com.adags.modules.encounters.infrastructure;
import com.adags.shared.authz.CareRelationshipPort;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;
import java.util.Map;
import java.util.UUID;
/** Active treatment assignment establishes continuity access; scope is checked separately. */
@Component
@Primary
public class EncounterCareRelationship implements CareRelationshipPort {
 private final NamedParameterJdbcTemplate jdbc;
 public EncounterCareRelationship(NamedParameterJdbcTemplate jdbc){this.jdbc=jdbc;}
 @Override public boolean hasCareRelationship(UUID actor,UUID patient) {
  return Boolean.TRUE.equals(jdbc.queryForObject("""
   SELECT EXISTS(SELECT 1 FROM encounter e
    JOIN patient_canonical_identity ci ON ci.alias_id=e.patient_id
    WHERE ci.patient_id=(SELECT patient_id FROM patient_canonical_identity WHERE alias_id=:patient)
    AND e.assigned_provider_id=:actor
    AND e.state NOT IN ('CANCELLED_IN_ERROR','CLOSED','DISCHARGED','REFERRED_OUT','DECEASED','LEFT_WITHOUT_BEING_SEEN','ABANDONED_UNPAID'))
    OR EXISTS(SELECT 1 FROM consultation_record cr
    JOIN encounter e ON e.id=cr.encounter_id
    JOIN patient_canonical_identity ci ON ci.alias_id=e.patient_id
    WHERE ci.patient_id=(SELECT patient_id FROM patient_canonical_identity WHERE alias_id=:patient)
    AND cr.author_id=:actor AND cr.status='FINALIZED'
    AND e.state IN ('CONSULT_COMPLETE','PENDING_SETTLEMENT','CLOSED'))
   """,Map.of("actor",actor,"patient",patient),Boolean.class));
 }
}
