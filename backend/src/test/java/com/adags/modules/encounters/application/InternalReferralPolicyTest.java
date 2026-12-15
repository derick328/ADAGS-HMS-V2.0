package com.adags.modules.encounters.application;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class InternalReferralPolicyTest {
    private static final String CLINICAL = "CONSULT_CLINICAL_OFFICER";
    private static final String DOCTOR = "CONSULT_GENERAL";
    private static final String SPECIALIST = "CONSULT_SPECIALIST";

    @Test
    void allowedRoutesHaveTheRequestedFeePolicy() {
        assertRoute(CLINICAL, CLINICAL, true, false);
        assertRoute(CLINICAL, DOCTOR, true, true);
        assertRoute(CLINICAL, SPECIALIST, true, true);
        assertRoute(DOCTOR, CLINICAL, false, false);
        assertRoute(DOCTOR, DOCTOR, true, false);
        assertRoute(DOCTOR, SPECIALIST, true, true);
        assertRoute(SPECIALIST, CLINICAL, false, false);
        assertRoute(SPECIALIST, DOCTOR, false, false);
        assertRoute(SPECIALIST, SPECIALIST, true, true);
    }

    private static void assertRoute(String source, String destination, boolean allowed, boolean charged) {
        assertThat(InternalReferralService.allowed(source, destination)).isEqualTo(allowed);
        if (allowed) assertThat(InternalReferralService.charged(source, destination)).isEqualTo(charged);
    }
}
