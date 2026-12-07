package com.adags.modules.patients.application;

import com.adags.modules.patients.domain.DuplicateCandidate;
import com.adags.modules.patients.domain.DuplicateCheckQuery;
import com.adags.modules.patients.domain.InsurancePolicy;
import com.adags.modules.patients.domain.NextOfKin;
import com.adags.modules.patients.domain.Patient;
import com.adags.modules.patients.domain.PatientAddress;
import com.adags.modules.patients.domain.PatientRepository;
import com.adags.shared.authz.AuditRecorder;
import com.adags.shared.events.DomainEventPublisher;
import com.adags.shared.numbering.GaplessNumberAllocator;
import com.adags.shared.settings.ProtocolSettingReader;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Clock;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

// 05-receptionist.md §4.3: duplicate check, hospital number, Patient +
// NextOfKin + PatientAddress[] + InsurancePolicy, audit entry, event — one
// transaction. Registration does not open an encounter (that module doesn't
// exist yet in this slice, and wouldn't belong here even if it did).
@Service
public class RegisterPatientService {

    private static final String HOSPITAL_NUMBER_SEQUENCE = "HOSPITAL_NO";
    private static final int HOSPITAL_NUMBER_PAD_WIDTH = 6;

    // The similarity threshold is read from protocol_setting so it can be
    // tuned without changing registration code.
    private static final String HIGH_SIMILARITY_THRESHOLD_KEY = "patients.duplicate_detection.high_similarity_threshold";

    private final PatientRepository patientRepository;
    private final GaplessNumberAllocator numberAllocator;
    private final AuditRecorder auditRecorder;
    private final DomainEventPublisher eventPublisher;
    private final Clock clock;
    private final ProtocolSettingReader protocolSettings;

    public RegisterPatientService(
            PatientRepository patientRepository,
            GaplessNumberAllocator numberAllocator,
            AuditRecorder auditRecorder,
            DomainEventPublisher eventPublisher,
            Clock clock,
            ProtocolSettingReader protocolSettings
    ) {
        this.patientRepository = patientRepository;
        this.numberAllocator = numberAllocator;
        this.auditRecorder = auditRecorder;
        this.eventPublisher = eventPublisher;
        this.clock = clock;
        this.protocolSettings = protocolSettings;
    }

    @Transactional
    public Patient register(RegisterPatientCommand command) {
        LocalDate dateOfBirth = resolveDateOfBirth(command);
        boolean dobIsEstimated = command.dateOfBirth() == null;

        rejectNextOfKinIsSameAsPatient(command, dateOfBirth);
        checkForDuplicates(command);

        String hospitalNo = numberAllocator.allocate(
                HOSPITAL_NUMBER_SEQUENCE, command.facilityId(), LocalDate.now(clock).getYear(), HOSPITAL_NUMBER_PAD_WIDTH);

        Patient toInsert = new Patient(null, hospitalNo, command.givenName(), command.middleName(),
                command.familyName(), dateOfBirth, dobIsEstimated, command.gender(), command.maritalStatus(),
                command.nationalId(), command.phone(), command.email(), command.occupation(), false, true, null);
        Patient saved = patientRepository.insert(toInsert, command.actorUserId());

        patientRepository.insertNextOfKin(withPatientId(command.nextOfKin(), saved.id()));
        for (PatientAddress address : command.addresses()) {
            patientRepository.insertAddress(withPatientId(address, saved.id()));
        }
        if (command.insurancePolicy() != null) {
            patientRepository.insertInsurancePolicy(withPatientId(command.insurancePolicy(), saved.id()));
        }

        auditRecorder.record(command.actorUserId(), "PATIENT_REGISTERED", "PATIENT", saved.id(), saved.id());
        eventPublisher.publish("PatientRegistered", Map.of(
                "patientId", saved.id().toString(),
                "hospitalNo", saved.hospitalNo()
        ));

        return saved;
    }

    private void checkForDuplicates(RegisterPatientCommand command) {
        double highSimilarityThreshold = protocolSettings.getDouble(HIGH_SIMILARITY_THRESHOLD_KEY);
        DuplicateCheckQuery query = new DuplicateCheckQuery(
                command.givenName(), command.middleName(), command.familyName(),
                command.nationalId(), highSimilarityThreshold);
        List<DuplicateCandidate> candidates = patientRepository.findDuplicateCandidates(query);
        if (candidates.stream().anyMatch(DuplicateCandidate::blocks)) {
            throw new DuplicatePatientException(candidates);
        }
    }

    private void rejectNextOfKinIsSameAsPatient(RegisterPatientCommand command, LocalDate dateOfBirth) {
        NextOfKin nok = command.nextOfKin();
        if (nok == null) {
            return;
        }
        if (!dateOfBirth.isAfter(LocalDate.now(clock).minusYears(18))
                && normalizedPhone(nok.phone()).equals(normalizedPhone(command.phone()))) {
            throw new IllegalArgumentException("Next of kin phone must not be the patient's own phone.");
        }
        String nokName = normalizedName(nok.fullName());
        String withMiddle = normalizedName(command.givenName() + " " + command.middleName() + " " + command.familyName());
        String withoutMiddle = normalizedName(command.givenName() + " " + command.familyName());
        if (nokName.equals(withMiddle) || nokName.equals(withoutMiddle)) {
            throw new IllegalArgumentException("Next of kin must be a different person from the patient.");
        }
    }

    private static String normalizedPhone(String phone) {
        return phone == null ? "" : phone.replaceAll("\\s+", "");
    }

    private static String normalizedName(String name) {
        return name == null ? "" : name.trim().replaceAll("\\s+", " ").toLowerCase();
    }

    private LocalDate resolveDateOfBirth(RegisterPatientCommand command) {
        if (command.dateOfBirth() != null) {
            return command.dateOfBirth();
        }
        if (command.ageYears() == null) {
            throw new IllegalArgumentException("Either dateOfBirth or ageYears must be provided.");
        }
        int months = command.ageMonths() == null ? 0 : command.ageMonths();
        return LocalDate.now(clock).minusYears(command.ageYears()).minusMonths(months);
    }

    private NextOfKin withPatientId(NextOfKin nextOfKin, UUID patientId) {
        return new NextOfKin(null, patientId, nextOfKin.fullName(), nextOfKin.relationship(),
                nextOfKin.relationshipOther(), nextOfKin.phone(), nextOfKin.isGuardian());
    }

    private PatientAddress withPatientId(PatientAddress address, UUID patientId) {
        return new PatientAddress(null, patientId, address.addressType(), address.region(),
                address.district(), address.ward(), address.streetOrVillage(), address.landmark());
    }

    private InsurancePolicy withPatientId(InsurancePolicy policy, UUID patientId) {
        return new InsurancePolicy(null, patientId, policy.schemeId(), policy.policyNumber(),
                policy.memberNumber(), policy.isPrincipal(), policy.principalName(),
                policy.validFrom(), policy.validTo(), policy.verificationStatus(), policy.verifiedAt());
    }
}
