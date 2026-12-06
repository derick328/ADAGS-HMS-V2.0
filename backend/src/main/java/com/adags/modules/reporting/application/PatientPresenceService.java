package com.adags.modules.reporting.application;

import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import java.time.Instant;
import java.util.*;

/** Administrative projection only: no clinical narratives, diagnoses or orders. */
@Service
public class PatientPresenceService {
 private final NamedParameterJdbcTemplate jdbc;
 public PatientPresenceService(NamedParameterJdbcTemplate jdbc) { this.jdbc=jdbc; }
 public record Presence(UUID encounterId, UUID patientId, String patientName, String hospitalNo,
   String state, String type, String stage, String presence, Instant arrivedAt, Instant departedAt, long visitNumber, UUID departureId) {}
 public List<Presence> list(UUID facilityId, UUID patientId, boolean departed) {
  var params=new HashMap<String,Object>(); params.put("facility",facilityId);
  String filter="";
  if(patientId!=null) { params.put("patient",patientId); filter=" AND v.patient_id=(SELECT patient_id FROM patient_canonical_identity WHERE alias_id=:patient)"; }
  else filter=departed ? " AND v.departed_at IS NOT NULL" : " AND (v.departed_at IS NULL OR v.presence='Needs review')";
  return jdbc.query("""
      SELECT v.*, v.visit_number + legacy.total AS combined_visit_number
      FROM patient_facility_presence v
      LEFT JOIN LATERAL (
        SELECT count(*) AS total FROM legacy_clinical_record
        WHERE patient_id=v.patient_id AND facility_id=v.facility_id
          AND source_table='appointments' AND source_status IN ('IN_PROGRESS','COMPLETED')
      ) legacy ON true
      WHERE v.facility_id=:facility
      """+filter+" ORDER BY v.arrived_at DESC LIMIT 200",params,(rs,n)->new Presence(
   rs.getObject("encounter_id",UUID.class),rs.getObject("patient_id",UUID.class),rs.getString("patient_name"),rs.getString("hospital_no"),
   rs.getString("state"),rs.getString("type"),rs.getString("stage"),rs.getString("presence"),rs.getTimestamp("arrived_at").toInstant(),
   rs.getTimestamp("departed_at")==null?null:rs.getTimestamp("departed_at").toInstant(),rs.getLong("combined_visit_number"),rs.getObject("departure_id",UUID.class)));
 }
 public record VisitSummary(UUID patientId,long totalVisits,long completedVisits,Instant firstVisit,Instant latestVisit,boolean activeEncounter) {}
 public List<VisitSummary> summaries(UUID facilityId,List<UUID> patientIds) {
  if(patientIds.isEmpty() || patientIds.size()>100) throw new IllegalArgumentException("Select 1–100 patients.");
  return jdbc.query("""
   SELECT requested.alias_id, count(v.encounter_id) + legacy.total AS total,
   count(*) FILTER (WHERE v.state IN ('CLOSED','DISCHARGED')) + legacy.completed AS completed,
   least(min(v.arrived_at), legacy.first_visit) AS first_visit,
   greatest(max(v.arrived_at), legacy.latest_visit) AS latest_visit,
   coalesce(bool_or(v.state NOT IN ('CLOSED','DISCHARGED','REFERRED_OUT','DECEASED','LEFT_WITHOUT_BEING_SEEN','ABANDONED_UNPAID')),false) AS active
   FROM patient_canonical_identity requested LEFT JOIN patient_facility_presence v
   ON v.patient_id=requested.patient_id AND v.facility_id=:facility
   LEFT JOIN LATERAL (
     SELECT count(*) AS total,
       count(*) FILTER (WHERE source_status = 'COMPLETED') AS completed,
       min(occurred_at) AS first_visit, max(occurred_at) AS latest_visit
     FROM legacy_clinical_record
     WHERE patient_id = requested.patient_id AND facility_id = :facility
       AND source_table = 'appointments'
       AND source_status IN ('IN_PROGRESS', 'COMPLETED')
   ) legacy ON true
   WHERE requested.alias_id IN (:patients)
   GROUP BY requested.alias_id, legacy.total, legacy.completed, legacy.first_visit, legacy.latest_visit
   """,Map.of("facility",facilityId,"patients",patientIds),(rs,n)->new VisitSummary(rs.getObject("alias_id",UUID.class),rs.getLong("total"),rs.getLong("completed"),
   rs.getTimestamp("first_visit")==null?null:rs.getTimestamp("first_visit").toInstant(),rs.getTimestamp("latest_visit")==null?null:rs.getTimestamp("latest_visit").toInstant(),rs.getBoolean("active")));
 }
}
