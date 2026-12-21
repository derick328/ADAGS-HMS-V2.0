package com.adags.modules.billing.application;

import com.adags.shared.authz.AuditRecorder;
import com.adags.shared.events.DomainEventPublisher;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Map;
import java.util.NoSuchElementException;
import java.util.UUID;

@Service
public class ArchiveCatalogItemService {
    private final NamedParameterJdbcTemplate jdbc;
    private final AuditRecorder audit;
    private final DomainEventPublisher events;

    public ArchiveCatalogItemService(NamedParameterJdbcTemplate jdbc, AuditRecorder audit,
                                     DomainEventPublisher events) {
        this.jdbc = jdbc;
        this.audit = audit;
        this.events = events;
    }

    @Transactional
    public void archive(UUID itemId, UUID actorId) {
        var params = new MapSqlParameterSource().addValue("id", itemId).addValue("actor", actorId);
        var states = jdbc.query("SELECT is_active, archived_at IS NOT NULL AS archived, code "
                + "FROM service_item WHERE id = :id FOR UPDATE", params,
                (rs, row) -> new State(rs.getBoolean("is_active"), rs.getBoolean("archived"), rs.getString("code")));
        if (states.isEmpty()) throw new NoSuchElementException("Catalogue item not found");
        State state = states.getFirst();
        if (state.archived()) return;
        if (state.active()) throw new IllegalArgumentException("Deactivate the item before deleting it");
        Long remainingStock = jdbc.queryForObject("""
                SELECT COALESCE(SUM(sb.quantity), 0)
                FROM stock_balance sb JOIN item i ON i.id = sb.item_id
                WHERE i.code = :code
                """, new MapSqlParameterSource("code", state.code()), Long.class);
        if (remainingStock != null && remainingStock > 0) {
            throw new IllegalArgumentException("Cannot archive an item while it has stock. Reconcile its inventory first.");
        }
        if (state.code().equals("CONSULT_CLINICAL_OFFICER") || state.code().equals("CONSULT_GENERAL")
                || state.code().equals("CONSULT_SPECIALIST")) {
            throw new IllegalArgumentException("Core consultation items cannot be deleted");
        }
        jdbc.update("UPDATE service_item SET archived_at = now(), archived_by = :actor WHERE id = :id", params);
        jdbc.update("UPDATE item SET active = FALSE WHERE code = :code",
                new MapSqlParameterSource("code", state.code()));
        audit.record(actorId, "CATALOG_ITEM_ARCHIVE", "SERVICE_ITEM", itemId, null);
        events.publish("CatalogItemArchived", Map.of("itemId", itemId.toString()));
    }

    private record State(boolean active, boolean archived, String code) {}
}
