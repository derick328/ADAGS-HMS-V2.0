package com.adags.modules.patients.infrastructure;

import com.adags.modules.patients.PatientFacade;
import com.adags.modules.patients.domain.InsurancePolicy;
import com.adags.modules.patients.domain.PatientRepository;
import com.adags.shared.kernel.PatientDemographics;
import com.adags.shared.kernel.PatientIdentity;
import com.adags.shared.kernel.PayerType;
import org.springframework.stereotype.Component;

import java.time.LocalDate;
import java.util.Optional;
import java.util.UUID;

@Component
public class PatientFacadeImpl implements PatientFacade {

    private final PatientRepository patientRepository;

    public PatientFacadeImpl(PatientRepository patientRepository) {
        this.patientRepository = patientRepository;
    }

    @Override
    public boolean exists(UUID patientId) {
        return patientRepository.findById(patientId).isPresent();
    }

    @Override
    public boolean needsPrescriptionDemographics(UUID patientId) {
        return patientRepository.findById(patientId)
                .map(patient -> patient.identityProvisional()
                        && (patient.dateOfBirth() == null || patient.gender() == null))
                .orElse(false);
    }

    @Override
    public PayerType resolvePayerType(UUID patientId, LocalDate onDate) {
        boolean hasActivePolicy = patientRepository.findInsurancePoliciesByPatientId(patientId).stream()
                .anyMatch(policy -> policy.isValidOn(onDate));
        return hasActivePolicy ? PayerType.INSURANCE : PayerType.CASH;
    }

    @Override
    public Optional<UUID> resolveActiveInsuranceSchemeId(UUID patientId, LocalDate onDate) {
        return patientRepository.findInsurancePoliciesByPatientId(patientId).stream()
                .filter(policy -> policy.isValidOn(onDate))
                .map(InsurancePolicy::schemeId)
                .findFirst();
    }

    @Override
    public boolean hasVerifiedActiveInsurancePolicy(UUID patientId, LocalDate onDate) {
        return patientRepository.findInsurancePoliciesByPatientId(patientId).stream()
                .anyMatch(policy -> policy.isValidOn(onDate) && "VERIFIED".equals(policy.verificationStatus()));
    }

    @Override
    public Optional<PatientDemographics> findDemographics(UUID patientId) {
        return patientRepository.findById(patientId)
                .filter(patient -> patient.dateOfBirth() != null && patient.gender() != null)
                .map(patient -> new PatientDemographics(patient.dateOfBirth(), patient.gender()));
    }

    @Override
    public Optional<PatientIdentity> findIdentity(UUID patientId) {
        return patientRepository.findById(patientId)
                .map(patient -> new PatientIdentity(
                        patient.hospitalNo(), patient.givenName(), patient.middleName(), patient.familyName()));
    }
    @Override
    public Optional<String> findNationalId(UUID patientId) {
        return patientRepository.findById(patientId).map(patient -> patient.nationalId());
    }
}
