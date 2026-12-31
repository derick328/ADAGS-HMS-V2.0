package com.adags.shared.catalogue;

import com.adags.shared.authz.AuditRecorder;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class DosageFormCatalogueTest {
    private final NamedParameterJdbcTemplate jdbc = mock(NamedParameterJdbcTemplate.class);
    private final AuditRecorder audit = mock(AuditRecorder.class);
    private final DosageFormCatalogue catalogue = new DosageFormCatalogue(jdbc, audit);

    @Test
    void addsManualFormWithStableCodeAndAudit() {
        UUID actor = UUID.randomUUID();
        when(jdbc.queryForObject(any(String.class), any(MapSqlParameterSource.class), eq(Integer.class)))
                .thenReturn(0, 1);
        var added = catalogue.add("  Applicator   Tube  ", actor);
        assertEquals("APPLICATOR_TUBE", added.code());
        assertEquals("Applicator Tube", added.label());
        assertEquals("APPLICATOR_TUBE", catalogue.requireSupported("applicator tube"));
        assertEquals(false, catalogue.automaticQuantity(added.code()));
        verify(audit).record(actor, "DOSAGE_FORM_CREATE", "DOSAGE_FORM", null, null);
    }

    @Test
    void refusesBuiltinName() {
        assertThrows(IllegalArgumentException.class, () -> catalogue.add("Tablet", UUID.randomUUID()));
    }
}
