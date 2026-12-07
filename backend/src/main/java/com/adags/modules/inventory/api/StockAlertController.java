package com.adags.modules.inventory.api;

import com.adags.modules.inventory.application.StockAlertService;
import com.adags.modules.inventory.application.StockAlertService.Alerts;
import com.adags.modules.inventory.domain.Store;
import com.adags.modules.inventory.domain.StoreRepository;
import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuthorizationService;
import com.adags.shared.authz.ScopeRef;
import com.adags.shared.authz.ScopeType;
import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotNull;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.math.BigDecimal;
import java.util.NoSuchElementException;
import java.util.UUID;

@RestController
@RequestMapping("/api/stock-alerts")
public class StockAlertController {
    private final StockAlertService alerts;
    private final StoreRepository stores;
    private final AuthorizationService authorization;

    public StockAlertController(StockAlertService alerts, StoreRepository stores, AuthorizationService authorization) {
        this.alerts = alerts;
        this.stores = stores;
        this.authorization = authorization;
    }

    public record SetMinimumRequest(@NotNull UUID itemId, @NotNull UUID storeId,
                                    @NotNull @DecimalMin("0") @Digits(integer = 14, fraction = 6)
                                    BigDecimal minimumQuantity) {}

    @GetMapping
    public Alerts list(@AuthenticationPrincipal Actor actor) {
        if (!authorization.hasPermission(actor, "STOCK_READ")) {
            throw new AccessDeniedException("Missing permission: STOCK_READ");
        }
        return alerts.alerts(stores.findAllActive().stream().filter(store -> "MAIN_PHARMACY".equals(store.type()))
                .map(Store::id)
                .filter(id -> authorization.hasPermission(actor, "STOCK_READ", ScopeRef.of(ScopeType.STORE, id)))
                .toList());
    }

    @GetMapping("/minimum")
    public StockAlertService.Minimum minimum(@RequestParam UUID itemId, @RequestParam UUID storeId,
                                              @AuthenticationPrincipal Actor actor) {
        requireStorePermission(actor, storeId, "STOCK_READ");
        return alerts.minimum(itemId, storeId);
    }

    @PutMapping("/minimum")
    public void setMinimum(@Valid @RequestBody SetMinimumRequest request,
                           @AuthenticationPrincipal Actor actor) {
        Store store = stores.findById(request.storeId())
                .filter(Store::active).orElseThrow(() -> new NoSuchElementException("Active store not found"));
        if (!"MAIN_PHARMACY".equals(store.type())) {
            throw new IllegalArgumentException("Minimum can only be set for a pharmacy store");
        }
        requireStorePermission(actor, store.id(), "STOCK_RESTOCK");
        alerts.setMinimum(request.itemId(), store.id(), request.minimumQuantity(), actor.userId());
    }

    private void requireStorePermission(Actor actor, UUID storeId, String permission) {
        Store store = stores.findById(storeId).filter(Store::active)
                .orElseThrow(() -> new NoSuchElementException("Active store not found"));
        if (!authorization.hasPermission(actor, permission, ScopeRef.of(ScopeType.STORE, store.id()))) {
            throw new AccessDeniedException("Missing scoped permission: " + permission);
        }
    }
}
