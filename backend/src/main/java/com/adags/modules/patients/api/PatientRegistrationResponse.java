package com.adags.modules.patients.api;

import com.adags.modules.patients.domain.InsurancePolicyRegistration;
import com.adags.modules.patients.domain.NextOfKin;
import com.adags.modules.patients.domain.Patient;
import com.adags.modules.patients.domain.PatientAddress;

import java.util.List;

/** Reception's recorded demographic details, including repeatable contact history. */
public record PatientRegistrationResponse(
        PatientResponse patient,
        String occupation,
        boolean identityProvisional,
        List<NextOfKin> nextOfKin,
        List<PatientAddress> addresses,
        List<InsurancePolicyRegistration> insurancePolicies
) {
    public static PatientRegistrationResponse from(Patient patient, boolean importedPatient,
            List<NextOfKin> nextOfKin, List<PatientAddress> addresses,
            List<InsurancePolicyRegistration> insurancePolicies) {
        return new PatientRegistrationResponse(PatientResponse.from(patient, importedPatient),
                patient.occupation(), patient.identityProvisional(), nextOfKin, addresses, insurancePolicies);
    }
}
