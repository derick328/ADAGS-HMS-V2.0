package com.adags.modules.billing.api;

import com.adags.modules.billing.application.PaidLineRefundService;
import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuthorizationService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/billing")
public class PaidLineRefundController {
    public record PaidLineRefundRequestBody(@NotBlank String reason) {}
    public record ReviewPaidLineRefundBody(boolean approve, String note) {}

    private final PaidLineRefundService service;
    private final AuthorizationService auth;

    public PaidLineRefundController(PaidLineRefundService service, AuthorizationService auth) {
        this.service = service;
        this.auth = auth;
    }

    @PostMapping("/invoice-lines/{lineId}/refund-requests")
    @ResponseStatus(HttpStatus.CREATED)
    public PaidLineRefundService.PaidLineRefundRequestView request(@PathVariable UUID lineId, @Valid @RequestBody PaidLineRefundRequestBody body,
                                                 @AuthenticationPrincipal Actor actor) {
        require(actor, "PAID_LINE_REFUND_REQUEST");
        return service.request(lineId, body.reason(), actor.userId());
    }

    @GetMapping("/paid-line-refund-requests/pending")
    public List<PaidLineRefundService.PaidLineRefundRequestView> pending(@AuthenticationPrincipal Actor actor) {
        require(actor, "PAID_LINE_REFUND_REVIEW");
        return service.pending();
    }

    @PostMapping("/paid-line-refund-requests/{id}/review")
    public PaidLineRefundService.PaidLineRefundRequestView review(@PathVariable UUID id, @Valid @RequestBody ReviewPaidLineRefundBody body,
                                                @AuthenticationPrincipal Actor actor) {
        require(actor, "PAID_LINE_REFUND_REVIEW");
        return service.review(id, body.approve(), body.note(), actor.userId());
    }

    private void require(Actor actor, String code) {
        if (!auth.hasPermission(actor, code)) throw new AccessDeniedException("Missing permission: " + code);
    }
}
