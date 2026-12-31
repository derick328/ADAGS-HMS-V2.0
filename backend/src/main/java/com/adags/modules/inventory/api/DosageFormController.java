package com.adags.modules.inventory.api;

import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuthorizationService;
import com.adags.shared.catalogue.DosageFormCatalogue;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@RequestMapping("/api/dosage-forms")
public class DosageFormController {
    public record AddRequest(@NotBlank String label) { }

    private final DosageFormCatalogue catalogue;
    private final AuthorizationService authorization;

    public DosageFormController(DosageFormCatalogue catalogue, AuthorizationService authorization) {
        this.catalogue = catalogue;
        this.authorization = authorization;
    }

    @GetMapping
    public List<DosageFormCatalogue.Entry> list(@AuthenticationPrincipal Actor actor) {
        if (!authorization.hasAnyPermission(actor, "STOCK_READ", "PHARMACY_ITEM_PROPOSE")) {
            throw new AccessDeniedException("Missing dosage form read permission");
        }
        return catalogue.listCustom();
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public DosageFormCatalogue.Entry add(@Valid @RequestBody AddRequest request,
                                         @AuthenticationPrincipal Actor actor) {
        if (!authorization.hasPermission(actor, "PHARMACY_ITEM_PROPOSE")) {
            throw new AccessDeniedException("Missing permission: PHARMACY_ITEM_PROPOSE");
        }
        return catalogue.add(request.label(), actor.userId());
    }
}
