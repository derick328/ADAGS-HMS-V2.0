package com.adags.modules.pharmacy.api;

import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuthorizationService;
import com.adags.shared.authz.AuditRecorder;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.NoSuchElementException;
import java.util.UUID;

@RestController
@RequestMapping("/api/medicine-supply-rules")
public class MedicineSupplyRuleController {
    private final NamedParameterJdbcTemplate jdbc;
    private final AuthorizationService authorization;
    private final AuditRecorder audit;

    public MedicineSupplyRuleController(NamedParameterJdbcTemplate jdbc, AuthorizationService authorization,
                                        AuditRecorder audit) {
        this.jdbc = jdbc;
        this.authorization = authorization;
        this.audit = audit;
    }

    public record Rule(UUID id, UUID itemId, String itemName, UUID packagingId, String unit, double factor,
                       String mode, String status, String packServiceCode, String reason) {}
    public record Proposal(@NotNull UUID packagingId, @NotNull String mode, @NotBlank String reason) {}
    public record Approval(String mode) {}
    public record Rejection(@NotBlank String reason) {}

    private static final String SELECT = """
        SELECT r.id, r.item_id, i.name AS item_name, r.packaging_id, p.packaging_unit, p.quantity_in_base_units,
               r.mode, r.status, r.pack_service_code, r.reason
        FROM medicine_supply_rule r JOIN medicine_packaging p ON p.id = r.packaging_id
        JOIN item i ON i.id = r.item_id
        """;

    private Rule map(java.sql.ResultSet rs, int row) throws java.sql.SQLException {
        return new Rule((UUID) rs.getObject("id"), (UUID) rs.getObject("item_id"), rs.getString("item_name"),
                (UUID) rs.getObject("packaging_id"), rs.getString("packaging_unit"),
                rs.getDouble("quantity_in_base_units"), rs.getString("mode"), rs.getString("status"),
                rs.getString("pack_service_code"), rs.getString("reason"));
    }

    @GetMapping("/items/{itemId}")
    public List<Rule> forItem(@PathVariable UUID itemId, @AuthenticationPrincipal Actor actor) {
        if (!authorization.hasAnyPermission(actor, "PRESCRIPTION_CREATE", "PACKAGING_PROPOSE", "PHARMACY_ITEM_APPROVE", "PRICE_CATALOG_READ"))
            throw new AccessDeniedException("Medicine supply rule read permission required");
        return jdbc.query(SELECT + " WHERE r.item_id=:item AND r.status='APPROVED'",
                new MapSqlParameterSource("item", itemId), this::map);
    }

    @GetMapping("/pending")
    public List<Rule> pending(@AuthenticationPrincipal Actor actor) {
        require(actor, "PHARMACY_ITEM_APPROVE");
        return jdbc.query(SELECT + " WHERE r.status='PROPOSED' ORDER BY r.proposed_at",
                new MapSqlParameterSource(), this::map);
    }

    @PostMapping("/items/{itemId}/proposals")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public Rule propose(@PathVariable UUID itemId, @Valid @RequestBody Proposal body,
                        @AuthenticationPrincipal Actor actor) {
        require(actor, "PACKAGING_PROPOSE");
        validateMode(body.mode());
        Integer count = jdbc.queryForObject("""
            SELECT count(*) FROM medicine_packaging
            WHERE id=:pack AND item_id=:item AND status='APPROVED' AND quantity_in_base_units > 1
            """, new MapSqlParameterSource().addValue("pack", body.packagingId()).addValue("item", itemId), Integer.class);
        if (count == null || count != 1) throw new IllegalArgumentException("Choose an approved multi-unit package for this medicine");
        UUID id = jdbc.queryForObject("""
            INSERT INTO medicine_supply_rule (item_id, packaging_id, mode, reason, proposed_by)
            VALUES (:item, :pack, :mode, :reason, :actor) RETURNING id
            """, new MapSqlParameterSource().addValue("item", itemId).addValue("pack", body.packagingId())
                .addValue("mode", body.mode()).addValue("reason", body.reason().trim())
                .addValue("actor", actor.userId()), UUID.class);
        audit.record(actor.userId(), "MEDICINE_SUPPLY_RULE_PROPOSED", "medicine_supply_rule", id, null);
        return jdbc.queryForObject(SELECT + " WHERE r.id=:id", new MapSqlParameterSource("id", id), this::map);
    }

    @PostMapping("/{id}/approve")
    @Transactional
    public Rule approve(@PathVariable UUID id, @RequestBody Approval body, @AuthenticationPrincipal Actor actor) {
        require(actor, "PHARMACY_ITEM_APPROVE");
        String mode = body.mode();
        validateMode(mode);
        var rows = jdbc.query("""
            SELECT r.item_id, r.packaging_id, r.proposed_by, i.code, i.name, p.packaging_unit, i.unit,
                   p.quantity_in_base_units, p.status AS packaging_status, p.can_split
            FROM medicine_supply_rule r JOIN item i ON i.id=r.item_id
            JOIN medicine_packaging p ON p.id=r.packaging_id
            WHERE r.id=:id AND r.status='PROPOSED' FOR UPDATE OF r
            """, new MapSqlParameterSource("id", id), (rs, n) -> new Object[]{
                rs.getObject("item_id"), rs.getObject("packaging_id"), rs.getObject("proposed_by"),
                rs.getString("code"), rs.getString("name"), rs.getString("packaging_unit"),
                rs.getString("unit"), rs.getDouble("quantity_in_base_units"), rs.getString("packaging_status"),
                rs.getBoolean("can_split")});
        if (rows.isEmpty()) throw new NoSuchElementException("Supply rule proposal not found");
        Object[] row = rows.getFirst();
        if (actor.userId().equals(row[2])) throw new IllegalArgumentException("A second person must approve this rule");
        if (!"APPROVED".equals(row[8])) throw new IllegalArgumentException("Packaging must still be approved");
        if ("PILLS_OR_PACKS".equals(mode) && !(Boolean) row[9])
            throw new IllegalArgumentException("This package cannot be split into individual units");
        String code = "PACK-" + row[1].toString();
        List<String> previousCodes = jdbc.query("""
                SELECT pack_service_code FROM medicine_supply_rule
                WHERE item_id=:item AND status='APPROVED' AND pack_service_code IS NOT NULL
                """, new MapSqlParameterSource("item", row[0]), (rs, n) -> rs.getString(1));
        jdbc.update("""
            INSERT INTO service_item (code, name, category, type, billing_category, is_active)
            VALUES (:code, :name, 'PHARMACY', 'PHARMACY', 'MEDICINES_AND_CONSUMABLES', TRUE)
            ON CONFLICT (code) DO UPDATE SET is_active=TRUE
            """, new MapSqlParameterSource().addValue("code", code)
                .addValue("name", row[4] + " — " + row[5] + " (" +
                        com.adags.shared.kernel.DecimalQuantity.format((Double) row[7]) + " " + row[6] + ")"));
        jdbc.update("UPDATE medicine_supply_rule SET status='SUPERSEDED' WHERE item_id=:item AND status='APPROVED'",
                new MapSqlParameterSource("item", row[0]));
        for (String previousCode : previousCodes) {
            if (!previousCode.equals(code)) jdbc.update("UPDATE service_item SET is_active=FALSE WHERE code=:code",
                    new MapSqlParameterSource("code", previousCode));
        }
        jdbc.update("""
            UPDATE medicine_supply_rule SET status='APPROVED', mode=:mode, reviewed_by=:actor,
                   reviewed_at=now(), pack_service_code=:code WHERE id=:id
            """, new MapSqlParameterSource().addValue("mode", mode).addValue("actor", actor.userId())
                .addValue("code", code).addValue("id", id));
        audit.record(actor.userId(), "MEDICINE_SUPPLY_RULE_APPROVED", "medicine_supply_rule", id, null);
        return jdbc.queryForObject(SELECT + " WHERE r.id=:id", new MapSqlParameterSource("id", id), this::map);
    }

    @PostMapping("/{id}/reject")
    @Transactional
    public void reject(@PathVariable UUID id, @Valid @RequestBody Rejection body, @AuthenticationPrincipal Actor actor) {
        require(actor, "PHARMACY_ITEM_APPROVE");
        int updated = jdbc.update("""
            UPDATE medicine_supply_rule SET status='REJECTED', reviewed_by=:actor,
                   reviewed_at=now(), rejection_reason=:reason
            WHERE id=:id AND status='PROPOSED' AND proposed_by<>:actor
            """, new MapSqlParameterSource().addValue("id", id).addValue("actor", actor.userId())
                .addValue("reason", body.reason().trim()));
        if (updated != 1) throw new IllegalArgumentException("Proposal cannot be rejected by its proposer or is no longer pending");
        audit.record(actor.userId(), "MEDICINE_SUPPLY_RULE_REJECTED", "medicine_supply_rule", id, null);
    }

    private void require(Actor actor, String permission) {
        if (!authorization.hasPermission(actor, permission)) throw new AccessDeniedException("Missing permission: " + permission);
    }
    private void validateMode(String mode) {
        if (!"PACK_ONLY".equals(mode) && !"PILLS_OR_PACKS".equals(mode))
            throw new IllegalArgumentException("Choose pack only or pills and packs");
    }
}
