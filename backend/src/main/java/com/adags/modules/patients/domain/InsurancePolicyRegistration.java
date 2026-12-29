package com.adags.modules.patients.domain;

import java.time.LocalDate;

public record InsurancePolicyRegistration(
        String schemeCode,
        String schemeName,
        String policyNumber,
        String memberNumber,
        boolean isPrincipal,
        String principalName,
        LocalDate validFrom,
        LocalDate validTo,
        String verificationStatus
) {}
