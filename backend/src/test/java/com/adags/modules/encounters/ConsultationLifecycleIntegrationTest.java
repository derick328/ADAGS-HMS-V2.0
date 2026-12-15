package com.adags.modules.encounters;

import com.adags.modules.clinical.application.AddDiagnosisService;
import com.adags.modules.clinical.domain.ConsultationRecord;
import com.adags.modules.clinical.domain.ConsultationRecordRepository;
import com.adags.modules.clinical.domain.DiagnosisCertainty;
import com.adags.modules.clinical.domain.InvalidConsultationRecordException;
import com.adags.modules.encounters.application.FinalizeConsultationCommand;
import com.adags.modules.encounters.application.FinalizeConsultationService;
import com.adags.modules.encounters.application.InvalidEncounterTransitionException;
import com.adags.modules.encounters.application.MarkAwaitingResultsService;
import com.adags.modules.encounters.application.InternalReferralService;
import com.adags.modules.billing.BillingFacade;
import com.adags.modules.billing.domain.BillingGateRejectedException;
import com.adags.modules.encounters.application.MoveToAwaitingConsultService;
import com.adags.shared.kernel.PayerType;
import com.adags.modules.encounters.application.OpenConsultationService;
import com.adags.modules.encounters.domain.DispositionOutcome;
import com.adags.modules.encounters.domain.Encounter;
import com.adags.modules.encounters.domain.EncounterState;
import com.adags.support.IntegrationTestSupport;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

import java.util.UUID;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ConsultationLifecycleIntegrationTest extends IntegrationTestSupport {

    private static final UUID BOOTSTRAP_FACILITY_ID = UUID.fromString("00000000-0000-0000-0000-000000000001");
    private final List<UUID> createdClinicians = new ArrayList<>();

    @Autowired
    private OpenConsultationService openConsultationService;

    @Autowired
    private MarkAwaitingResultsService markAwaitingResultsService;

    @Autowired
    private FinalizeConsultationService finalizeConsultationService;

    @Autowired
    private InternalReferralService internalReferrals;

    @Autowired
    private BillingFacade billing;

    @Autowired
    private MoveToAwaitingConsultService moveToAwaitingConsult;

    @Autowired
    private AddDiagnosisService addDiagnosisService;

    @Autowired
    private ConsultationRecordRepository consultationRecordRepository;

    @Autowired
    private NamedParameterJdbcTemplate jdbcTemplate;

    @AfterEach
    void cleanUp() {
        jdbcTemplate.update("""
                        TRUNCATE diagnosis, consultation_record, encounter_event, encounter, patient,
                                 icd10_code CASCADE
                        """,
                new MapSqlParameterSource());
        for (UUID clinician : createdClinicians) {
            jdbcTemplate.update("DELETE FROM department_staff WHERE user_id = :id", new MapSqlParameterSource("id", clinician));
            jdbcTemplate.update("DELETE FROM role_assignment WHERE user_id = :id", new MapSqlParameterSource("id", clinician));
        }
        createdClinicians.clear();
    }

    @Test
    void openTransitionsAwaitingConsultToInConsultAndCreatesAnOpenRecord() {
        UUID encounterId = insertFixtureEncounter("AWAITING_CONSULT");
        UUID doctorId = bootstrapAdminId();

        UUID consultationRecordId = openConsultationService.open(encounterId, doctorId);

        assertThat(consultationRecordId).isNotNull();
        assertThat(currentState(encounterId)).isEqualTo(EncounterState.IN_CONSULT);
        assertThat(consultationRecordRepository.findOpenByEncounterAndAuthor(encounterId, doctorId)).isPresent();
    }

    // The encounter-level transition is NOT repeatable — once IN_CONSULT,
    // a second open() is a transition-graph violation, matching every other
    // encounter transition in this codebase. The resumable half lives one
    // layer down: ClinicalFacade.openConsultationRecord returns the same
    // OPEN ConsultationRecord id if called again for the same pair, which
    // is what lets a doctor's crashed browser tab reload into the same
    // draft rather than losing it — it just isn't reached through this
    // service a second time once the encounter has already moved.
    @Test
    void aSecondOpenCallFailsOnceTheEncounterHasAlreadyMovedToInConsult() {
        UUID encounterId = insertFixtureEncounter("AWAITING_CONSULT");
        UUID doctorId = bootstrapAdminId();

        UUID first = openConsultationService.open(encounterId, doctorId);

        assertThatThrownBy(() -> openConsultationService.open(encounterId, doctorId))
                .isInstanceOf(InvalidEncounterTransitionException.class);
        assertThat(first).isNotNull();
    }

    @Test
    void openOnAnEncounterNotAwaitingConsultIsRejected() {
        UUID encounterId = insertFixtureEncounter("AWAITING_TRIAGE");

        assertThatThrownBy(() -> openConsultationService.open(encounterId, bootstrapAdminId()))
                .isInstanceOf(InvalidEncounterTransitionException.class);
    }

    @Test
    void markAwaitingResultsTransitionsInConsultToAwaitingResults() {
        UUID encounterId = insertFixtureEncounter("IN_CONSULT");

        markAwaitingResultsService.markAwaitingResults(encounterId, bootstrapAdminId());

        assertThat(currentState(encounterId)).isEqualTo(EncounterState.AWAITING_RESULTS);
    }

    @Test
    void finalizeToConsultCompleteTransitionsTheEncounterAndTheNote() {
        UUID encounterId = insertFixtureEncounter("IN_CONSULT");
        UUID doctorId = bootstrapAdminId();
        UUID consultationRecordId = openAndFillConsultationRecord(encounterId, doctorId);
        addPrimaryDiagnosis(encounterId, consultationRecordId, doctorId);

        Encounter result = finalizeConsultationService.finalize(
                new FinalizeConsultationCommand(encounterId, doctorId, DispositionOutcome.CONSULT_COMPLETE, false, null));

        assertThat(result.state()).isEqualTo(EncounterState.CONSULT_COMPLETE);
        assertThat(currentState(encounterId)).isEqualTo(EncounterState.CONSULT_COMPLETE);
    }

    @Test
    void finalizeToDeceasedTransitionsTheEncounter() {
        UUID encounterId = insertFixtureEncounter("IN_CONSULT");
        UUID doctorId = bootstrapAdminId();
        UUID consultationRecordId = openAndFillConsultationRecord(encounterId, doctorId);
        addPrimaryDiagnosis(encounterId, consultationRecordId, doctorId);

        Encounter result = finalizeConsultationService.finalize(
                new FinalizeConsultationCommand(encounterId, doctorId, DispositionOutcome.DECEASED, false, null));

        assertThat(result.state()).isEqualTo(EncounterState.DECEASED);
    }

    @Test
    void doctorToDoctorReferralIsFreeAndCreatesASecondConsultation() {
        UUID encounterId = insertFixtureEncounter("IN_CONSULT");
        UUID source = clinician(encounterId, "DOCTOR");
        UUID destination = clinician(encounterId, "DOCTOR");
        jdbcTemplate.update("UPDATE encounter SET assigned_provider_id = :provider WHERE id = :id",
                new MapSqlParameterSource().addValue("provider", source).addValue("id", encounterId));
        postInitialConsultationCharge(encounterId, source);
        UUID sourceRecord = openAndFillConsultationRecord(encounterId, source);
        addPrimaryDiagnosis(encounterId, sourceRecord, source);

        Encounter referred = finalizeConsultationService.finalize(new FinalizeConsultationCommand(
                encounterId, source, DispositionOutcome.INTERNAL_REFERRAL, false, null,
                destination, "Needs a second clinical opinion"));

        assertThat(referred.state()).isEqualTo(EncounterState.AWAITING_CONSULT);
        assertThat(referred.assignedProviderId()).isEqualTo(destination);
        assertThat(internalReferrals.history(encounterId)).hasSize(1);
        assertThat(internalReferrals.latestPaymentLineId(encounterId)).isNull();
        UUID destinationRecord = openConsultationService.open(encounterId, destination);
        assertThat(destinationRecord).isNotEqualTo(sourceRecord);
    }

    @Test
    void doctorToSpecialistReferralPostsTheFullNewFee() {
        UUID encounterId = insertFixtureEncounter("IN_CONSULT");
        UUID source = clinician(encounterId, "DOCTOR");
        UUID destination = clinician(encounterId, "SPECIALIST_DOCTOR");
        jdbcTemplate.update("UPDATE encounter SET assigned_provider_id = :provider WHERE id = :id",
                new MapSqlParameterSource().addValue("provider", source).addValue("id", encounterId));
        postInitialConsultationCharge(encounterId, source);
        UUID sourceRecord = openAndFillConsultationRecord(encounterId, source);
        addPrimaryDiagnosis(encounterId, sourceRecord, source);

        Encounter referred = finalizeConsultationService.finalize(new FinalizeConsultationCommand(
                encounterId, source, DispositionOutcome.INTERNAL_REFERRAL, false, null,
                destination, "Specialist assessment needed"));

        assertThat(referred.state()).isEqualTo(EncounterState.AWAITING_PAYMENT);
        assertThat(referred.assignedProviderId()).isEqualTo(destination);
        UUID lineId = internalReferrals.latestPaymentLineId(encounterId);
        assertThat(lineId).isNotNull();
        assertThat(jdbcTemplate.queryForObject("SELECT gross_minor FROM invoice_line WHERE id = :id",
                new MapSqlParameterSource("id", lineId), Long.class))
                .isEqualTo(billing.previewConsultationFee(destination, PayerType.CASH).amountMinor());
        assertThatThrownBy(() -> moveToAwaitingConsult.moveToAwaitingConsult(encounterId, bootstrapAdminId()))
                .isInstanceOf(BillingGateRejectedException.class);
        assertThat(currentState(encounterId)).isEqualTo(EncounterState.AWAITING_PAYMENT);
    }

    // The core invariant: if the note doesn't validate, the encounter must
    // not move — same reasoning as the triage submission's billing step.
    @Test
    void finalizeRollsBackTheEncounterWhenTheNoteFailsValidation() {
        UUID encounterId = insertFixtureEncounter("IN_CONSULT");
        UUID doctorId = bootstrapAdminId();
        // Opened but left blank — no history, no exam, no diagnosis.
        consultationRecordRepository.insert(ConsultationRecord.open(encounterId, doctorId));

        assertThatThrownBy(() -> finalizeConsultationService.finalize(
                new FinalizeConsultationCommand(encounterId, doctorId, DispositionOutcome.CONSULT_COMPLETE, false, null)))
                .isInstanceOf(InvalidConsultationRecordException.class);

        assertThat(currentState(encounterId)).isEqualTo(EncounterState.IN_CONSULT);
    }

    @Test
    void finalizeOnAnEncounterNotInConsultIsRejected() {
        UUID encounterId = insertFixtureEncounter("AWAITING_CONSULT");

        assertThatThrownBy(() -> finalizeConsultationService.finalize(
                new FinalizeConsultationCommand(encounterId, bootstrapAdminId(), DispositionOutcome.CONSULT_COMPLETE, false, null)))
                .isInstanceOf(InvalidEncounterTransitionException.class);
    }

    private UUID openAndFillConsultationRecord(UUID encounterId, UUID doctorId) {
        UUID consultationRecordId = consultationRecordRepository.insert(
                ConsultationRecord.open(encounterId, doctorId)).id();
        consultationRecordRepository.autosave(consultationRecordId, "Fever for 3 days", null, null, null, null,
                "Alert, mild pallor", null, "Awaiting malaria RDT");
        return consultationRecordId;
    }

    private void addPrimaryDiagnosis(UUID encounterId, UUID consultationRecordId, UUID doctorId) {
        jdbcTemplate.update("""
                        INSERT INTO icd10_code (code, title, icd10_release) VALUES ('B50.9', 'P. falciparum malaria, unspecified', '2019')
                        ON CONFLICT (code) DO NOTHING
                        """, new MapSqlParameterSource());
        addDiagnosisService.addDiagnosis(encounterId, consultationRecordId, "B50.9", null,
                DiagnosisCertainty.PROVISIONAL, true, doctorId);
        jdbcTemplate.update("""
                        INSERT INTO icd10_code (code, title, icd10_release) VALUES ('B54', 'Unspecified malaria', '2019')
                        ON CONFLICT (code) DO NOTHING
                        """, new MapSqlParameterSource());
        addDiagnosisService.addDiagnosis(encounterId, consultationRecordId, "B54", null,
                DiagnosisCertainty.CONFIRMED, false, doctorId);
    }

    private EncounterState currentState(UUID encounterId) {
        return EncounterState.valueOf(jdbcTemplate.queryForObject(
                "SELECT state FROM encounter WHERE id = :id",
                new MapSqlParameterSource("id", encounterId), String.class));
    }

    private UUID insertFixtureEncounter(String state) {
        UUID patientId = jdbcTemplate.queryForObject("""
                        INSERT INTO patient (hospital_no, given_name, family_name, date_of_birth, gender, phone)
                        VALUES (:hospitalNo, 'Test', 'Patient', DATE '1990-01-01', 'MALE', '+255700000000')
                        RETURNING id
                        """,
                new MapSqlParameterSource("hospitalNo", "TEST-" + UUID.randomUUID()), UUID.class);

        UUID departmentId = jdbcTemplate.queryForObject("""
                        INSERT INTO department (facility_id, category_id, code, name) VALUES (:facilityId, (SELECT id FROM department_category WHERE code = 'GENERAL_CLINICAL'), :code, :code)
                        RETURNING id
                        """,
                new MapSqlParameterSource()
                        .addValue("facilityId", BOOTSTRAP_FACILITY_ID)
                        .addValue("code", "TESTDEPT-" + UUID.randomUUID().toString().substring(0, 8)),
                UUID.class);

        return jdbcTemplate.queryForObject("""
                        INSERT INTO encounter (patient_id, facility_id, department_id, assigned_provider_id, type, state, payer_type, created_by)
                        VALUES (:patientId, :facilityId, :departmentId, (SELECT id FROM app_user WHERE username = 'admin'), 'OUTPATIENT', :state, 'CASH',
                                (SELECT id FROM app_user WHERE username = 'admin'))
                        RETURNING id
                        """,
                new MapSqlParameterSource()
                        .addValue("patientId", patientId)
                        .addValue("facilityId", BOOTSTRAP_FACILITY_ID)
                        .addValue("departmentId", departmentId)
                        .addValue("state", state),
                UUID.class);
    }

    private void postInitialConsultationCharge(UUID encounterId, UUID providerId) {
        UUID patientId = jdbcTemplate.queryForObject("SELECT patient_id FROM encounter WHERE id = :id",
                new MapSqlParameterSource("id", encounterId), UUID.class);
        billing.postConsultationCharge(encounterId, patientId, BOOTSTRAP_FACILITY_ID, PayerType.CASH,
                UUID.randomUUID(), providerId, providerId);
    }

    private UUID clinician(UUID encounterId, String roleCode) {
        UUID userId = jdbcTemplate.queryForObject("""
                INSERT INTO app_user (username, password_hash)
                VALUES (:username, 'test-hash') RETURNING id
                """, new MapSqlParameterSource("username", "referral-" + UUID.randomUUID()), UUID.class);
        createdClinicians.add(userId);
        UUID departmentId = jdbcTemplate.queryForObject("SELECT department_id FROM encounter WHERE id = :id",
                new MapSqlParameterSource("id", encounterId), UUID.class);
        jdbcTemplate.update("""
                INSERT INTO role_assignment (user_id, role_id, scope_type, scope_id, granted_by)
                VALUES (:userId, (SELECT id FROM role WHERE code = :role), 'DEPARTMENT', :departmentId, :admin)
                """, new MapSqlParameterSource().addValue("userId", userId).addValue("role", roleCode)
                .addValue("departmentId", departmentId).addValue("admin", bootstrapAdminId()));
        jdbcTemplate.update("""
                INSERT INTO department_staff (department_id, user_id, is_primary, assigned_by)
                VALUES (:departmentId, :userId, true, :admin)
                """, new MapSqlParameterSource().addValue("departmentId", departmentId)
                .addValue("userId", userId).addValue("admin", bootstrapAdminId()));
        return userId;
    }

    private UUID bootstrapAdminId() {
        return jdbcTemplate.queryForObject(
                "SELECT id FROM app_user WHERE username = 'admin'", new MapSqlParameterSource(), UUID.class);
    }
}
