package com.adags.modules.inventory.api;

import com.adags.modules.identity.IdentityFacade;
import com.adags.modules.inventory.application.CreateLabStockRequestCommand;
import com.adags.modules.inventory.application.CreateLabStockRequestService;
import com.adags.modules.inventory.application.ReleaseLabStockRequestCommand;
import com.adags.modules.inventory.application.ReleaseLabStockRequestService;
import com.adags.modules.inventory.application.ReviewLabStockRequestService;
import com.adags.modules.inventory.domain.Item;
import com.adags.modules.inventory.domain.ItemRepository;
import com.adags.modules.inventory.domain.LabStockRequest;
import com.adags.modules.inventory.domain.LabStockRequestRepository;
import com.adags.modules.inventory.domain.StoreRepository;
import com.adags.shared.authz.Actor;
import com.adags.shared.authz.AuthorizationService;
import com.adags.shared.authz.ScopeRef;
import com.adags.shared.authz.ScopeType;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.NoSuchElementException;
import java.util.UUID;

// 12-pharmacist.md §7/§8: request-and-release, the pattern the ward
// sub-store flow will reuse later. No billing gate — internal movement,
// not a patient-facing dispense.
@RestController
@RequestMapping("/api/lab-stock-requests")
public class LabStockRequestController {

    private final CreateLabStockRequestService createLabStockRequestService;
    private final ReleaseLabStockRequestService releaseLabStockRequestService;
    private final ReviewLabStockRequestService reviewLabStockRequestService;
    private final LabStockRequestRepository labStockRequestRepository;
    private final ItemRepository itemRepository;
    private final IdentityFacade identityFacade;
    private final AuthorizationService authorizationService;
    private final NamedParameterJdbcTemplate jdbc;
    private final StoreRepository stores;

    public LabStockRequestController(
            CreateLabStockRequestService createLabStockRequestService,
            ReleaseLabStockRequestService releaseLabStockRequestService,
            ReviewLabStockRequestService reviewLabStockRequestService,
            LabStockRequestRepository labStockRequestRepository,
            ItemRepository itemRepository,
            IdentityFacade identityFacade,
            AuthorizationService authorizationService,
            NamedParameterJdbcTemplate jdbc,
            StoreRepository stores
    ) {
        this.createLabStockRequestService = createLabStockRequestService;
        this.releaseLabStockRequestService = releaseLabStockRequestService;
        this.reviewLabStockRequestService = reviewLabStockRequestService;
        this.labStockRequestRepository = labStockRequestRepository;
        this.itemRepository = itemRepository;
        this.identityFacade = identityFacade;
        this.authorizationService = authorizationService;
        this.jdbc = jdbc;
        this.stores = stores;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public LabStockRequestResponse create(@Valid @RequestBody CreateLabStockRequestRequest request, @AuthenticationPrincipal Actor actor) {
        requirePermission(actor, "LAB_STOCK_REQUEST_CREATE");
        var store=stores.findById(request.requestingStoreId()).orElseThrow(() -> new NoSuchElementException("Store not found"));
        if (!store.active() || !store.type().equals("LAB") || !authorizationService.hasPermission(actor,
                "LAB_STOCK_REQUEST_CREATE",ScopeRef.of(ScopeType.STORE,store.id())))
            throw new AccessDeniedException("Laboratory store access denied");
        LabStockRequest created = createLabStockRequestService.create(new CreateLabStockRequestCommand(
                request.itemId(), request.requestedQuantity(), request.requestingStoreId(), actor.userId(),
                request.requestNotes()));
        return LabStockRequestResponse.from(created);
    }

    // 15-lab-technician.md §5: the Stock Requests screen's own list —
    // status, response notes, pending count for the sidebar badge.
    @GetMapping("/mine")
    public List<LabStockRequestResponse> mine(@AuthenticationPrincipal Actor actor) {
        requirePermission(actor, "LAB_STOCK_REQUEST_CREATE");
        return labStockRequestRepository.findByRequestedBy(actor.userId()).stream()
                .filter(r -> authorizationService.hasPermission(actor,"LAB_STOCK_REQUEST_CREATE",
                        ScopeRef.of(ScopeType.STORE,r.requestingStoreId())))
                .map(r -> LabStockRequestResponse.from(r).withReceived(receivedQuantity(r.id())))
                .toList();
    }

    @GetMapping("/{id}")
    public LabStockRequestResponse get(@PathVariable UUID id, @AuthenticationPrincipal Actor actor) {
        LabStockRequest request = labStockRequestRepository.findById(id)
                .orElseThrow(() -> new NoSuchElementException("Lab stock request not found: " + id));
        if (!authorizationService.hasPermission(actor, "STOCK_READ",
                ScopeRef.of(ScopeType.STORE, request.requestingStoreId())))
            throw new AccessDeniedException("Missing scoped permission: STOCK_READ");
        return LabStockRequestResponse.from(request).withReceived(receivedQuantity(request.id()));
    }

    public record ReceiptInput(String idempotencyKey, double quantity, String discrepancyNote) { }
    public record ReceiptConfirmation(UUID id, UUID requestId, double quantity, double totalReceived,
                                      String discrepancyNote) { }

    /** Transfer movements have already credited LAB; this records physical acknowledgement only. */
    @PostMapping("/{id}/receive")
    @org.springframework.transaction.annotation.Transactional
    public ReceiptConfirmation receive(@PathVariable UUID id, @RequestBody ReceiptInput input,
                                       @AuthenticationPrincipal Actor actor) {
        LabStockRequest request = labStockRequestRepository.findById(id)
                .orElseThrow(() -> new NoSuchElementException("Lab stock request not found"));
        if (!authorizationService.hasPermission(actor, "LAB_STOCK_RECEIVE",
                ScopeRef.of(ScopeType.STORE, request.requestingStoreId())))
            throw new AccessDeniedException("Missing scoped permission: LAB_STOCK_RECEIVE");
        if (input.idempotencyKey() == null || input.idempotencyKey().isBlank() ||
                !Double.isFinite(input.quantity()) || input.quantity() < 0)
            throw new IllegalArgumentException("Receipt key and nonnegative quantity are required");
        var p = new MapSqlParameterSource().addValue("id",id).addValue("key",input.idempotencyKey());
        List<ReceiptConfirmation> existing = jdbc.query("""
                SELECT r.id,r.request_id,r.quantity,q.received_quantity,r.discrepancy_note FROM lab_stock_request_receipt r
                JOIN lab_stock_request q ON q.id=r.request_id WHERE r.idempotency_key=:key
                """,p,(rs,row) -> new ReceiptConfirmation((UUID)rs.getObject("id"),
                (UUID)rs.getObject("request_id"),rs.getDouble("quantity"),rs.getDouble("received_quantity"),
                rs.getString("discrepancy_note")));
        if (!existing.isEmpty()) {
            ReceiptConfirmation prior=existing.getFirst();
            if (!prior.requestId().equals(id) || prior.quantity()!=input.quantity() ||
                    !java.util.Objects.equals(prior.discrepancyNote(),input.discrepancyNote()))
                throw new IllegalArgumentException("Receipt key was used for another request");
            return prior;
        }
        var quantities=jdbc.query("""
                SELECT released_quantity,received_quantity FROM lab_stock_request WHERE id=:id FOR UPDATE
                """,p,(rs,row) -> new double[]{rs.getDouble(1),rs.getDouble(2)}).getFirst();
        double unreceived=quantities[0]-quantities[1];
        if (unreceived<=0 || input.quantity()>unreceived)
            throw new IllegalArgumentException("Received quantity exceeds unacknowledged issued quantity");
        if (input.quantity()<unreceived && (input.discrepancyNote()==null || input.discrepancyNote().isBlank()))
            throw new IllegalArgumentException("A discrepancy note is required for a short receipt");
        UUID receiptId=UUID.randomUUID();
        jdbc.update("""
                INSERT INTO lab_stock_request_receipt(id,request_id,idempotency_key,quantity,discrepancy_note,received_by)
                VALUES (:receipt,:id,:key,:quantity,:note,:actor)
                """,p.addValue("receipt",receiptId).addValue("quantity",input.quantity())
                .addValue("note",input.discrepancyNote()).addValue("actor",actor.userId()));
        jdbc.update("UPDATE lab_stock_request SET received_quantity=received_quantity+:quantity WHERE id=:id",p);
        return new ReceiptConfirmation(receiptId,id,input.quantity(),quantities[1]+input.quantity(),input.discrepancyNote());
    }

    // 12-pharmacist.md §8: the pharmacist's review queue — every open
    // request across every lab technician, oldest first.
    @GetMapping("/pending")
    public List<LabStockRequestQueueRowResponse> pending(@AuthenticationPrincipal Actor actor) {
        requirePermission(actor, "LAB_STOCK_REQUEST_REVIEW");
        return labStockRequestRepository.findOpen().stream()
                .filter(r -> authorizationService.hasPermission(actor,"LAB_STOCK_REQUEST_REVIEW",
                        ScopeRef.of(ScopeType.STORE,r.requestingStoreId())))
                .map(this::toQueueRow).toList();
    }

    private LabStockRequestQueueRowResponse toQueueRow(LabStockRequest request) {
        Item item = itemRepository.findById(request.itemId()).orElse(null);
        String requestedByUsername = identityFacade.findUsername(request.requestedBy()).orElse(null);
        return new LabStockRequestQueueRowResponse(
                request.id(), request.itemId(), item == null ? null : item.code(),
                item == null ? "Unknown item" : item.name(), request.requestedQuantity(), request.releasedQuantity(),
                request.remaining(), request.requestingStoreId(), request.requestedBy(), requestedByUsername,
                request.requestedAt(), request.status(), request.requestNotes());
    }

    @PostMapping("/{id}/release")
    public LabStockRequestResponse release(
            @PathVariable UUID id, @Valid @RequestBody ReleaseLabStockRequestRequest request, @AuthenticationPrincipal Actor actor
    ) {
        requireReviewScope(actor,id);
        LabStockRequest released = releaseLabStockRequestService.release(
                new ReleaseLabStockRequestCommand(id, request.batchId(), request.quantity(), actor.userId()));
        return LabStockRequestResponse.from(released);
    }

    @PostMapping("/{id}/reject")
    public LabStockRequestResponse reject(
            @PathVariable UUID id, @Valid @RequestBody RespondToLabStockRequestRequest request, @AuthenticationPrincipal Actor actor
    ) {
        requireReviewScope(actor,id);
        return LabStockRequestResponse.from(
                reviewLabStockRequestService.reject(id, request.responseNotes(), actor.userId()));
    }

    @PostMapping("/{id}/close")
    public LabStockRequestResponse close(
            @PathVariable UUID id, @Valid @RequestBody RespondToLabStockRequestRequest request, @AuthenticationPrincipal Actor actor
    ) {
        requireReviewScope(actor,id);
        return LabStockRequestResponse.from(
                reviewLabStockRequestService.close(id, request.responseNotes(), actor.userId()));
    }

    private void requirePermission(Actor actor, String permissionCode) {
        if (!authorizationService.hasPermission(actor, permissionCode)) {
            throw new AccessDeniedException("Missing permission: " + permissionCode);
        }
    }

    private double receivedQuantity(UUID requestId) {
        return jdbc.queryForObject("SELECT received_quantity FROM lab_stock_request WHERE id=:id",
                new MapSqlParameterSource("id",requestId),Double.class);
    }

    private void requireReviewScope(Actor actor,UUID id) {
        var request=labStockRequestRepository.findById(id).orElseThrow(() -> new NoSuchElementException("Lab stock request not found"));
        if (!authorizationService.hasPermission(actor,"LAB_STOCK_REQUEST_REVIEW",
                ScopeRef.of(ScopeType.STORE,request.requestingStoreId())))
            throw new AccessDeniedException("Laboratory stock review access denied");
    }
}
