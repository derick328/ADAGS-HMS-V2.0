package com.adags.modules.patients.application;

import com.adags.modules.patients.domain.DuplicateCheckQuery;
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
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Service
public class RegisterPrescriptionPatientService {
    private final PatientRepository patients;
    private final GaplessNumberAllocator numbers;
    private final ProtocolSettingReader settings;
    private final AuditRecorder audit;
    private final DomainEventPublisher events;
    private final Clock clock;

    public RegisterPrescriptionPatientService(PatientRepository patients, GaplessNumberAllocator numbers,
            ProtocolSettingReader settings, AuditRecorder audit, DomainEventPublisher events, Clock clock) {
        this.patients = patients;
        this.numbers = numbers;
        this.settings = settings;
        this.audit = audit;
        this.events = events;
        this.clock = clock;
    }

    @Transactional
    public Patient register(String givenName, String familyName, String phone, String region, String location,
            int ageYears, String gender,
            UUID facilityId, UUID actorId) {
        if (ageYears < 0 || ageYears > 120) throw new IllegalArgumentException("Age must be between 0 and 120 years.");
        if (!Set.of("MALE", "FEMALE", "OTHER", "PREFER_NOT_TO_SAY").contains(gender))
            throw new IllegalArgumentException("Choose a valid gender.");
        var candidates = patients.findDuplicateCandidates(new DuplicateCheckQuery(givenName, null, familyName,
                null, settings.getDouble("patients.duplicate_detection.high_similarity_threshold")));
        if (candidates.stream().anyMatch(candidate -> candidate.blocks())) throw new DuplicatePatientException(candidates);
        String hospitalNo = numbers.allocate("HOSPITAL_NO", facilityId, LocalDate.now(clock).getYear(), 6);
        Patient patient = patients.insert(new Patient(null, hospitalNo, givenName.trim(), null, familyName.trim(),
                LocalDate.now(clock).minusYears(ageYears), true, gender, null, null,
                phone.trim(), null, null, true, true, null), actorId);
        if ((region != null && !region.isBlank()) || (location != null && !location.isBlank()))
            patients.insertAddress(new PatientAddress(null, patient.id(), "CURRENT",
                    region == null || region.isBlank() ? null : region.trim(), null, null,
                    location == null || location.isBlank() ? null : location.trim(), null));
        audit.record(actorId, "PRESCRIPTION_PATIENT_REGISTERED", "PATIENT", patient.id(), patient.id());
        events.publish("PatientRegistered", Map.of("patientId", patient.id().toString(), "hospitalNo", hospitalNo));
        return patient;
    }
}
