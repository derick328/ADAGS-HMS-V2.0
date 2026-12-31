package com.adags.shared.kernel;

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class DosageFormTest {
    @Test
    void recognizesEveryFormWithoutStrippingMeaningfulEndings() {
        assertEquals(178, DosageForm.values().length);
        for (DosageForm form : DosageForm.values()) {
            assertEquals(form, DosageForm.fromCatalogue(form.name()));
            assertEquals(form, DosageForm.fromCatalogue(form.name().toLowerCase().replace('_', ' ')));
        }
        assertEquals(DosageForm.ORALLY_DISINTEGRATING_TABLET_ODT,
                DosageForm.fromCatalogue("Orally Disintegrating Tablet (ODT)"));
        assertEquals(DosageForm.FILM_COATED_TABLET, DosageForm.fromCatalogue("Film-Coated Tablet"));
        assertEquals(DosageForm.EFFERVESCENT_POWDER, DosageForm.fromCatalogue("Effervescent Powder"));
        assertEquals(DosageForm.POWDER, DosageForm.fromCatalogue("Powder"));
        assertEquals(DosageForm.POWDER_FOR_ORAL_SOLUTION, DosageForm.fromCatalogue("Powder for Oral Solution"));
        assertEquals(DosageForm.CANNULA, DosageForm.fromCatalogue("Canulla"));
        for (DosageForm form : new DosageForm[] {DosageForm.SYRINGE, DosageForm.INHALER,
                DosageForm.CANNULA, DosageForm.TUBE}) {
            assertFalse(form.automaticQuantity());
            assertEquals(form.name(), form.baseUnit());
        }
    }

    @Test
    void canonicalizesLegacyTabletsAndPreservesQuantityPolicy() {
        for (String alias : new String[] {"Tablet", "Tablets", "Oral Tablets"}) {
            DosageForm form = DosageForm.requireSupported(alias);
            assertEquals(DosageForm.TABLET, form);
            assertEquals("TABLET", form.baseUnit());
            assertTrue(form.automaticQuantity());
        }
        assertEquals(DosageForm.CAPSULE, DosageForm.fromCatalogue("Capsules"));
        assertFalse(DosageForm.INHALATION_GAS.automaticQuantity());
        assertNull(DosageForm.fromCatalogue("Unknown form"));
    }
}
