package com.adags.modules.inventory.api;

import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuthorizationService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/medicine-suggestions")
public class MedicineSuggestionController {
    private final NamedParameterJdbcTemplate jdbc;
    private final AuthorizationService authorization;

    public MedicineSuggestionController(NamedParameterJdbcTemplate jdbc, AuthorizationService authorization) {
        this.jdbc = jdbc;
        this.authorization = authorization;
    }

    public record SuggestionRequest(@NotBlank @Size(max = 200) String medicineName,
                                    @NotBlank @Size(max = 2000) String details) { }
    public record Suggestion(UUID id, String medicineName, String details, UUID suggestedBy, Instant suggestedAt) { }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public Suggestion create(@Valid @RequestBody SuggestionRequest request, @AuthenticationPrincipal Actor actor) {
        if (!authorization.hasPermission(actor, "PRESCRIPTION_CREATE")) {
            throw new AccessDeniedException("Missing permission: PRESCRIPTION_CREATE");
        }
        var params = new MapSqlParameterSource().addValue("name", request.medicineName().trim())
                .addValue("details", request.details().trim()).addValue("userId", actor.userId());
        return jdbc.queryForObject("INSERT INTO medicine_suggestion (medicine_name, details, suggested_by) "
                + "VALUES (:name, :details, :userId) RETURNING id, medicine_name, details, suggested_by, suggested_at",
                params, (rs, row) -> map(rs));
    }

    @GetMapping
    public List<Suggestion> list(@RequestParam(defaultValue = "0") int page,
                                 @RequestParam(defaultValue = "15") int pageSize,
                                 @AuthenticationPrincipal Actor actor) {
        if (!authorization.hasPermission(actor, "PHARMACY_ITEM_PROPOSE")
                && !authorization.hasPermission(actor, "PHARMACY_ITEM_APPROVE")) {
            throw new AccessDeniedException("Missing pharmacy proposal permission");
        }
        if (page < 0 || pageSize < 1 || pageSize > 100) throw new IllegalArgumentException("Invalid pagination parameters");
        return jdbc.query("SELECT id, medicine_name, details, suggested_by, suggested_at FROM medicine_suggestion "
                + "ORDER BY suggested_at DESC, id DESC LIMIT :limit OFFSET :offset",
                new MapSqlParameterSource().addValue("limit", pageSize).addValue("offset", Math.multiplyExact(page, pageSize)),
                (rs, row) -> map(rs));
    }

    private static Suggestion map(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new Suggestion((UUID) rs.getObject("id"), rs.getString("medicine_name"), rs.getString("details"),
                (UUID) rs.getObject("suggested_by"), rs.getTimestamp("suggested_at").toInstant());
    }
}
