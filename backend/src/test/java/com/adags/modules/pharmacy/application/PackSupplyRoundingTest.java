package com.adags.modules.pharmacy.application;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class PackSupplyRoundingTest {
    @Test
    void roundsTreatmentUpToWholePacksWithoutChangingTheTreatmentQuantity() {
        assertThat(PlacePrescriptionService.roundedPackSupply(2, 3)).isEqualTo(3);
        assertThat(PlacePrescriptionService.roundedPackSupply(4, 3)).isEqualTo(6);
        assertThat(PlacePrescriptionService.roundedPackSupply(3, 3)).isEqualTo(3);
    }
}
