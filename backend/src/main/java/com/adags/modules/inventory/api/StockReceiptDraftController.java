package com.adags.modules.inventory.api;

import com.adags.modules.inventory.domain.Store;
import com.adags.modules.inventory.domain.StoreRepository;
import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuthorizationService;
import com.adags.shared.authz.ScopeRef;
import com.adags.shared.authz.ScopeType;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/stock-receipts/drafts")
public class StockReceiptDraftController {
    private final NamedParameterJdbcTemplate jdbc;
    private final StoreRepository stores;
    private final AuthorizationService authorization;
    private final ObjectMapper mapper;

    public StockReceiptDraftController(NamedParameterJdbcTemplate jdbc, StoreRepository stores,
                                       AuthorizationService authorization, ObjectMapper mapper) {
        this.jdbc = jdbc;
        this.stores = stores;
        this.authorization = authorization;
        this.mapper = mapper;
    }

    public record Draft(UUID id, UUID storeId, long revision, Instant updatedAt, JsonNode formState) {}
    public record SaveDraft(UUID storeId, Long expectedRevision, JsonNode formState) {}

    @GetMapping
    public List<Draft> list(@RequestParam UUID storeId, @AuthenticationPrincipal Actor actor) {
        requireStore(storeId, actor);
        return jdbc.query("SELECT id, store_id, revision, updated_at, form_state::text AS form_state "
                        + "FROM stock_receipt_draft WHERE owner_id = :owner AND store_id = :store "
                        + "ORDER BY updated_at DESC",
                new MapSqlParameterSource().addValue("owner", actor.userId()).addValue("store", storeId),
                (rs, row) -> map(rs.getObject("id", UUID.class), rs.getObject("store_id", UUID.class),
                        rs.getLong("revision"), rs.getTimestamp("updated_at"), rs.getString("form_state")));
    }

    @GetMapping("/{id}")
    public Draft get(@PathVariable UUID id, @AuthenticationPrincipal Actor actor) {
        Draft draft = own(id, actor);
        requireStore(draft.storeId(), actor);
        return draft;
    }

    @PutMapping("/{id}")
    public Draft save(@PathVariable UUID id, @RequestBody SaveDraft request,
                      @AuthenticationPrincipal Actor actor) {
        if (request.storeId() == null || request.formState() == null || !request.formState().isObject()
                || request.formState().toString().length() > 200_000) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid stock-in draft");
        }
        requireStore(request.storeId(), actor);
        var params = new MapSqlParameterSource().addValue("id", id).addValue("store", request.storeId())
                .addValue("owner", actor.userId()).addValue("state", request.formState().toString())
                .addValue("revision", request.expectedRevision());
        int changed;
        if (request.expectedRevision() == null) {
            changed = jdbc.update("INSERT INTO stock_receipt_draft(id, store_id, owner_id, form_state) "
                    + "VALUES (:id, :store, :owner, CAST(:state AS jsonb)) ON CONFLICT (id) DO NOTHING", params);
        } else {
            changed = jdbc.update("UPDATE stock_receipt_draft SET form_state = CAST(:state AS jsonb), "
                    + "revision = revision + 1, updated_at = now() WHERE id = :id AND store_id = :store "
                    + "AND owner_id = :owner AND revision = :revision", params);
        }
        if (changed == 0) throw new ResponseStatusException(HttpStatus.CONFLICT,
                "Draft changed elsewhere. Reload it before saving again.");
        return own(id, actor);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable UUID id, @AuthenticationPrincipal Actor actor) {
        Draft draft = own(id, actor);
        requireStore(draft.storeId(), actor);
        jdbc.update("DELETE FROM stock_receipt_draft WHERE id = :id AND owner_id = :owner",
                new MapSqlParameterSource().addValue("id", id).addValue("owner", actor.userId()));
    }

    private Draft own(UUID id, Actor actor) {
        List<Draft> rows = jdbc.query("SELECT id, store_id, revision, updated_at, form_state::text AS form_state "
                        + "FROM stock_receipt_draft WHERE id = :id AND owner_id = :owner",
                new MapSqlParameterSource().addValue("id", id).addValue("owner", actor.userId()),
                (rs, row) -> map(rs.getObject("id", UUID.class), rs.getObject("store_id", UUID.class),
                        rs.getLong("revision"), rs.getTimestamp("updated_at"), rs.getString("form_state")));
        if (rows.isEmpty()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Draft not found");
        return rows.getFirst();
    }

    private Draft map(UUID id, UUID store, long revision, Timestamp updated, String state) {
        try { return new Draft(id, store, revision, updated.toInstant(), mapper.readTree(state)); }
        catch (Exception ex) { throw new IllegalStateException("Invalid saved stock-in draft", ex); }
    }

    private void requireStore(UUID storeId, Actor actor) {
        Store store = stores.findById(storeId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Store not found"));
        if (!store.active() || !"MAIN_PHARMACY".equals(store.type())
                || !authorization.hasPermission(actor, "STOCK_RESTOCK", ScopeRef.of(ScopeType.STORE, storeId))) {
            throw new AccessDeniedException("Missing stock-in access to this store");
        }
    }
}
