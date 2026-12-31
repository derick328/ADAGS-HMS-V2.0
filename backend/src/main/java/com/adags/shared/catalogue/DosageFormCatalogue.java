package com.adags.shared.catalogue;

import com.adags.shared.authz.AuditRecorder;
import com.adags.shared.kernel.DosageForm;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Locale;
import java.util.UUID;

/** Built-in presentations plus pharmacist-defined manual-quantity forms. */
@Service
public class DosageFormCatalogue {
    public record Entry(String code, String label) { }

    private final NamedParameterJdbcTemplate jdbc;
    private final AuditRecorder audit;

    public DosageFormCatalogue(NamedParameterJdbcTemplate jdbc, AuditRecorder audit) {
        this.jdbc = jdbc;
        this.audit = audit;
    }

    public static String normalize(String value) {
        if (value == null) return "";
        String code = value.trim().toUpperCase(Locale.ROOT).replaceAll("[^A-Z0-9]+", "_")
                .replaceAll("^_|_$", "");
        return code.equals("CANULLA") ? "CANNULA" : code;
    }

    public List<Entry> listCustom() {
        return jdbc.query("SELECT code, label FROM custom_dosage_form ORDER BY label, code",
                (rs, row) -> new Entry(rs.getString("code"), rs.getString("label")));
    }

    public boolean supported(String value) {
        if (DosageForm.fromCatalogue(value) != null) return true;
        String code = normalize(value);
        if (code.isEmpty()) return false;
        Integer count = jdbc.queryForObject("SELECT count(*) FROM custom_dosage_form WHERE code = :code",
                new MapSqlParameterSource("code", code), Integer.class);
        return count != null && count > 0;
    }

    public String requireSupported(String value) {
        DosageForm builtIn = DosageForm.fromCatalogue(value);
        if (builtIn != null) return builtIn.name();
        String code = normalize(value);
        if (!supported(code)) throw new IllegalArgumentException("Select a supported dosage form.");
        return code;
    }

    public boolean automaticQuantity(String value) {
        DosageForm builtIn = DosageForm.fromCatalogue(value);
        return builtIn != null && builtIn.automaticQuantity();
    }

    @Transactional
    public Entry add(String label, UUID actorId) {
        String display = label == null ? "" : label.trim().replaceAll("\\s+", " ");
        String code = normalize(display);
        if (display.length() < 2 || display.length() > 80 || !display.matches("[\\p{L}][\\p{L}0-9 /()_-]*")
                || !code.matches("[A-Z][A-Z0-9_]{1,79}")) {
            throw new IllegalArgumentException("Enter a dosage form name of 2 to 80 letters, numbers or spaces.");
        }
        if (DosageForm.fromCatalogue(code) != null || supported(code)) {
            throw new IllegalArgumentException("This dosage form already exists.");
        }
        try {
            jdbc.update("INSERT INTO custom_dosage_form (code, label, created_by) VALUES (:code, :label, :actor)",
                    new MapSqlParameterSource().addValue("code", code).addValue("label", display).addValue("actor", actorId));
        } catch (DuplicateKeyException duplicate) {
            throw new IllegalArgumentException("This dosage form already exists.");
        }
        audit.record(actorId, "DOSAGE_FORM_CREATE", "DOSAGE_FORM", null, null);
        return new Entry(code, display);
    }
}
